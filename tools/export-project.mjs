import {execFileSync} from 'node:child_process';
import {cp, lstat, mkdir, mkdtemp, readFile, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lockLocalWorkspace} from './local-workspace-lock.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const [mode, target, ...extra] = process.argv.slice(2);
if (!['offline','online','full','source'].includes(mode) || extra.length) {
  throw new Error('用法：node tools/export-project.mjs offline|online|full|source [目标父目录]');
}
const destination = resolve(target ?? join(root,'local',mode === 'source' ? 'release' : 'exports'));
const workspace = join(root,'local','workstation');
const manifest = JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const geodata = ['data/curation','data/inventory.json','data/sources/osm/campus-2026-12-03.json',
  'data/sources/overture/campus-environment-2026-11-18.geojson','data/sources/terrain/terrarium-campus.json'];
const source = ['README.md','CHANGELOG.md','.env.example','.gitattributes','.gitignore',
  'package.json','package-lock.json','tsconfig.json','apps','packages','tools','deploy','help', ...geodata];
const online = ['CHANGELOG.md','.env.example','package-lock.json','packages/contracts','apps/api',
  'help/部署.md','help/数据与导出.md','deploy','dist/server','data/generated/scene.json',...geodata];
const privatePaths = ['docs','data/intake','local/intake','local/reference','local/photo-modeling',
  'local/workstation/database','local/workstation/photos','local/workstation/building-checks.json',
  'local/workstation/review-archive'];
const sourceTypes = new Set(['.md','.example','.json','.geojson','.html','.css','.js','.mjs','.ts','.py','.sql','.ps1']);
const sourceDotfiles = new Set(['.gitignore','.gitattributes','.env.example']);
const ignoredDirectories = new Set(['node_modules','__pycache__','.git','.idea','.venv','.agents','.codex']);

async function copyPath(out, path, privateCopy = false) {
  await mkdir(dirname(join(out,path)),{recursive:true});
  await cp(join(root,path), join(out,path), {
    recursive:true,errorOnExist:true,force:false,
    async filter(path) {
      const name = basename(path);
      const item = await lstat(path);
      if (item.isSymbolicLink() || ignoredDirectories.has(name)) return false;
      if (item.isDirectory()) return true;
      if (!item.isFile()) return false;
      if (sourceDotfiles.has(name)) return true;
      if (name.startsWith('.') || name === 'session-secret' || name === 'postmaster.pid') return false;
      if (privateCopy) return !path.includes(join('local','photo-modeling')) || extname(name) !== '.mjs';
      return sourceTypes.has(extname(name).toLowerCase()) && name !== 'building-checks.json' &&
        (mode !== 'online' || !name.endsWith('.test.ts'));
    },
  });
}

let unlock;
if (mode === 'full') {
  await stat(join(workspace,'database','PG_VERSION'));
  unlock = lockLocalWorkspace(workspace);
}
try {
  if (mode === 'offline' || mode === 'online') {
    execFileSync('python',[join(root,'tools','geo','compile_scene.py')],{cwd:root,stdio:'inherit'});
    const {build} = await import('vite');
    await build({configFile:join(root,'apps','web','vite.config.mjs'), mode:mode === 'online' ? 'server' : 'offline'});
  }
  await mkdir(destination,{recursive:true});
  const out = await mkdtemp(join(destination,`pixel-sdu-wh-${mode}-`));
  if (mode === 'offline') {
    await cp(join(root,'dist','offline','index.html'),join(out,'index.html'));
    console.log('离线版 ' + join(out,'index.html'));
  } else {
    const included = [];
    for (const path of mode === 'online' ? online : source) {
      await copyPath(out,path);
      included.push(path);
    }
    if (mode === 'full') {
      for (const path of privatePaths) {
        try { await stat(join(root,path)); }
        catch (error) {
          if (error.code === 'ENOENT') continue;
          throw error;
        }
        await copyPath(out,path,true);
        included.push(path);
      }
    }
    if (mode === 'online') {
      const scripts = Object.fromEntries(['start','admin:bootstrap','admin:create-user'].map(name => [name,manifest.scripts[name]]));
      await writeFile(join(out,'package.json'),JSON.stringify({...manifest,scripts},null,2)+'\n');
      await writeFile(join(out,'README.md'),'# 像素崴砖 · 在线版\n\n部署步骤见 [Windows 部署](help/部署.md)。\n');
      included.push('package.json','README.md');
    }
    if (mode !== 'source') {
      await writeFile(join(out,'export-manifest.json'), JSON.stringify({
        format:2, mode, version:manifest.version, createdAt:new Date().toISOString(), included,
      },null,2)+'\n');
    }
    console.log('导出目录 ' + out);
  }
} finally {
  unlock?.();
}
