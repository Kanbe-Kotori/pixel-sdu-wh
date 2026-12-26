import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {cp, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile} from 'node:fs/promises';
import {basename, dirname, extname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lockLocalWorkspace} from './local-workspace-lock.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const [mode, target, ...extra] = process.argv.slice(2);
if (!['offline','beta','online','full','source'].includes(mode) || extra.length) {
  throw new Error('用法：node tools/export-project.mjs offline|beta|online|full|source [目标父目录]');
}
const server = mode === 'online' || mode === 'beta';
const destination = resolve(target ?? join(root,'local',mode === 'source' ? 'release' : 'exports'));
const workspace = join(root,'local','workstation');
const versionRegistry = 'local/export-versions';
const manifest = JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const geodata = ['data/curation','data/inventory.json','data/sources/osm/campus-2026-12-03.json',
  'data/sources/overture/campus-environment-2026-11-18.geojson','data/sources/terrain/terrarium-campus.json'];
const source = ['README.md','CHANGELOG.md','.env.example','.gitattributes','.gitignore',
  'package.json','package-lock.json','tsconfig.json','apps','packages','tools','deploy','help', ...geodata];
const online = ['CHANGELOG.md','.env.example','package-lock.json','packages/contracts','apps/api',
  'help/部署.md','help/数据与导出.md','deploy',...geodata];
const beta = ['package-lock.json','packages/contracts','apps/api','help/部署.md'];
const privatePaths = ['docs','data/intake','local/intake','local/reference','local/photo-modeling',
  'local/workstation/database','local/workstation/photos','local/workstation/building-checks.json',
  'local/workstation/review-archive'];
const sourceTypes = new Set(['.md','.example','.json','.geojson','.html','.css','.js','.mjs','.ts','.py','.sql','.ps1']);
const sourceDotfiles = new Set(['.gitignore','.gitattributes','.env.example']);
const ignoredDirectories = new Set(['node_modules','__pycache__','.git','.idea','.venv','.agents','.codex']);
const codePaths = ['.env.example','package.json','package-lock.json','tsconfig.json','apps','packages','tools','deploy'];

// Include only the shipped images, never arbitrary local reference photos.
const shippedImages = new Set(['naiwa.png','sdu-sign.png','venue-code.png','campus-z17.jpg','campus-sentinel.png'].map(name=>join(root,'apps','web','src','media',name)));
function isSourceFile(path) {
  if (shippedImages.has(path)) return true;
  const name=basename(path);
  return name === 'Dockerfile' || sourceDotfiles.has(name) ||
    (!name.startsWith('.') && sourceTypes.has(extname(name).toLowerCase()) && name !== 'building-checks.json');
}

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
      return isSourceFile(path) && (!server || !name.endsWith('.test.ts'));
    },
  });
}

async function codeVersion() {
  const hash = createHash('sha256');
  async function include(path) {
    const name = basename(path);
    const item = await lstat(path);
    if (item.isSymbolicLink() || ignoredDirectories.has(name)) return;
    if (item.isDirectory()) {
      for (const entry of (await readdir(path)).sort()) await include(join(path,entry));
    } else if (item.isFile() && isSourceFile(path) && extname(name) !== '.md') {
      const contents = await readFile(path);
      hash.update(relative(root,path).split(sep).join('/') + '\0' + contents.length + '\0').update(contents);
    }
  }
  for (const path of codePaths) await include(join(root,path));
  const sha256 = hash.digest('hex');
  let gitCommit;
  try {
    gitCommit = execFileSync('git',['rev-parse','--verify','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  } catch { /* Source archives also export without Git. */ }
  return { id:`${manifest.version}-${sha256.slice(0,10)}`, sha256, gitCommit };
}

function mapVersion(scene) {
  const ordered = JSON.stringify(scene,(_key,value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key,value[key]])) : value);
  const sha256 = createHash('sha256').update(ordered).digest('hex');
  return { id:sha256.slice(0,12), sha256 };
}

async function backedUpMap(out) {
  const {PGlite} = await import('@electric-sql/pglite');
  const db = new PGlite(join(out,'local','workstation','database'));
  try {
    const {rows:[tables]} = await db.query("SELECT to_regclass('public.scene_head') IS NOT NULL AS has_head");
    if (!tables.has_head) return;
    const {rows:[active]} = await db.query('SELECT h.revision,h.version,v.scene FROM scene_head h JOIN scene_versions v ON v.id=h.version');
    if (active) return {...mapVersion(active.scene), revision:active.revision, publicationId:active.version};
  } finally {
    await db.close();
  }
}

const formatNumber = (number, width = 4) => String(number).padStart(width,'0');

async function reserveNumber(kind, value) {
  const directory = join(root,versionRegistry,kind);
  await mkdir(directory,{recursive:true});
  const pending = join(directory,`.pending-${randomUUID()}`);
  await writeFile(pending,value,{flag:'wx'});
  try {
    let number = 1;
    while (true) {
      const entry = join(directory,`${number}.txt`);
      try {
        if (await readFile(entry,'utf8') === value) return number;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        try {
          // Publish the complete entry atomically before another export can use this number.
          await link(pending,entry);
          return number;
        } catch (conflict) {
          if (conflict.code !== 'EEXIST') throw conflict;
          continue;
        }
      }
      number++;
    }
  } finally {
    await unlink(pending);
  }
}

function checkDestination(path) {
  if ([...source,...privatePaths,versionRegistry].some((input) => {
    const fromInput = relative(join(root,input),path);
    return !fromInput || (!isAbsolute(fromInput) && fromInput !== '..' && !fromInput.startsWith('..' + sep));
  })) throw new Error('请选择项目源码和本机数据目录以外的导出位置。');
}

checkDestination(destination);
let unlock;
if (mode === 'full') {
  await stat(join(workspace,'database','PG_VERSION'));
  unlock = lockLocalWorkspace(workspace);
}
let staging, exportParent;
try {
  await mkdir(destination,{recursive:true});
  exportParent = await realpath(destination);
  checkDestination(exportParent);
  staging = await mkdtemp(join(exportParent,'.pixel-sdu-wh-export-'));
  const out = join(staging,'package');
  await mkdir(out);
  const included = [];
  let code, projectMap, publishedMap, compiledScene;
  if (mode !== 'source') {
    code = await codeVersion();
    const compilation = join(staging,'compiled');
    compiledScene = join(compilation,'scene.json');
    execFileSync('python',[join(root,'tools','geo','compile_scene.py'),'--output',compilation],{cwd:root,stdio:'inherit'});
    projectMap = mapVersion(JSON.parse(await readFile(compiledScene,'utf8')));
    // The UI and the manifest must use the same content-based numbers.
    projectMap.number = await reserveNumber('map',projectMap.sha256);
    code.number = await reserveNumber('code',code.sha256);
  }
  if (mode === 'offline' || server) {
    const {build} = await import('vite');
    process.env.CAMPUS_BUILD_SCENE_PATH = compiledScene;
    process.env.CAMPUS_EXPORT_LABEL = `地图 ${formatNumber(projectMap.number)} · 代码 ${formatNumber(code.number)}`;
    await build({ configFile:join(root,'apps','web','vite.config.mjs'), mode:mode === 'online' ? 'server' : mode,
      build:{outDir:server ? join(out,'dist','server') : out} });
  }
  if (mode === 'offline') {
    included.push('index.html');
  } else {
    for (const path of mode === 'beta' ? beta : mode === 'online' ? online : source) {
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
      publishedMap = await backedUpMap(out);
    }
    if (server) {
      const scenePath = 'data/generated/scene.json';
      await mkdir(dirname(join(out,scenePath)),{recursive:true});
      await cp(compiledScene,join(out,scenePath));
      const scripts = mode === 'beta' ? {start:'node --env-file-if-exists=.env apps/api/main.ts --serve-web --beta'}
        : Object.fromEntries(['start','admin:bootstrap','admin:create-user'].map(name => [name,manifest.scripts[name]]));
      await writeFile(join(out,'package.json'),JSON.stringify({...manifest,scripts},null,2)+'\n');
      const edition = mode === 'beta' ? '删档内测版' : '在线版';
      const instructions = mode === 'beta' ? 'CloudBase 云托管' : 'Windows 部署';
      await writeFile(join(out,'README.md'),`# 像素崴砖 · ${edition}\n\n部署步骤见 [${instructions}](help/部署.md)。\n`);
      included.push(scenePath,'dist/server','package.json','README.md');
      if (mode === 'beta') {
        await cp(join(root,'deploy','cloudbase','Dockerfile'),join(out,'Dockerfile'));
        included.push('Dockerfile');
      }
    }
  }
  const suffix = basename(staging).slice('.pixel-sdu-wh-export-'.length);
  let folder = `pixel-sdu-wh-${mode}-${suffix}`;
  if (mode !== 'source') {
    if (publishedMap) publishedMap.number = await reserveNumber('map',publishedMap.sha256);
    const map = publishedMap ?? projectMap;
    const exportNumber = await reserveNumber('export',randomUUID());
    folder = `pixel-sdu-wh-${formatNumber(exportNumber,6)}-${mode}-map-${formatNumber(map.number)}-code-${formatNumber(code.number)}`;
    if (mode === 'full') {
      await copyPath(out,versionRegistry,true);
      included.push(versionRegistry);
    }
    await writeFile(join(out,'export-manifest.json'), JSON.stringify({
      format:4, mode, exportNumber, version:manifest.version, map, projectMap, code, createdAt:new Date().toISOString(), included,
    },null,2)+'\n');
  }
  let name = join(exportParent,folder);
  // A restored backup can share an output folder with the original workspace.
  if (mode !== 'source') {
    const existing = await lstat(name).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing) name += '-' + BigInt('0x' + Buffer.from(suffix).toString('hex'));
  }
  await rename(out,name);
  console.log('导出目录 ' + name);
  if (mode === 'offline') console.log('离线版 ' + join(name,'index.html'));
} finally {
  try {
    if (staging && dirname(staging) === exportParent && basename(staging).startsWith('.pixel-sdu-wh-export-')) {
      await rm(staging,{recursive:true,force:true});
    }
  } finally {
    unlock?.();
  }
}
