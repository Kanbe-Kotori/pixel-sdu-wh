import { readFile, stat } from 'node:fs/promises';
import { resolve,extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { packTerrain, unpackTerrain } from './scene-transfer.mjs';
import { defineConfig,normalizePath } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = fileURLToPath(new URL('./', import.meta.url));
const defaultScene = fileURLToPath(new URL('../../data/generated/scene.json', import.meta.url));
const satelliteId = '\0virtual:campus-satellite';
const moduleId = '\0virtual:campus-scene';
const aboutModuleId = '\0virtual:campus-about';
const aboutFile = fileURLToPath(new URL('../../local/about.txt',import.meta.url));
const noticeModuleId = '\0virtual:campus-beta-notice';
const noticeFile = fileURLToPath(new URL('../../local/beta-notice.txt',import.meta.url));
const defaultNotice = [
  '「卫星」可在主画面切换高清卫星图和模型俯视图，确认后才会下载影像。「办事」可扫码或在线预约场馆。「导览」把运动场和运动馆收在同一组，宿舍楼单独一组。按 M 打开大地图，切换常用地点和宿舍楼。操作指南末尾和「探索」里都有「地点分享」，点地图选位置，拖动滑杆调整视角。可以选填留言和相约时间，再保存地点卡或发给游戏内好友。在「聊天室 → 好友与地点」添加好友和查收地点。',
  '手机端现在用左下角摇杆移动，步行时推到底可以跑步。飞无人机时，摇杆控制水平飞行，右侧按钮调高度。拖动画面可以转动镜头。',
  '无人机飞行赛现有两条赛道，各自计榜。「练习赛道 · 双湖巡游」有 9 道宽检查环，可以自动升空并低速平飞。「第一赛季 · 环校园」有 34 道检查环，途中要穿过拱廊和门洞。',
  '在「探索」选无人机飞行赛，或走近南门飞行领航员，点击对话提示或按 F。选择赛道，等倒计时结束后出发。',
  '账号、聊天和飞行成绩保存在本次部署的本地数据库里，下次版本更新时会清空。',
  '像素崴砖目前处于早期删档内测，校园建模和玩法仍在完善。网页投稿暂未开放，欢迎通过右上角「关于」加入 QQ 群交流，或在 GitHub 提交 PR。',
].join('\n\n');

const defaultImage = resolve(root,'src/media/campus-z17.jpg');
const shareFile = resolve(root,'../../local/share-bases.json');

async function shareConfig(version) {
  let settings = {};
  try { settings = JSON.parse(await readFile(shareFile,'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const prefix = settings[version] || (version==='local' ? 'http://localhost:{port}/' : '');
  const port = version==='local' ? settings.localPort ?? 5178 : undefined;
  if (port!==undefined && (!Number.isInteger(port) || port<1 || port>65535)) {
    throw new Error('local/share-bases.json 中的 localPort 应为 1 到 65535 之间的整数。');
  }
  if (prefix) {
    const url = new URL(version==='local' ? prefix.replace('{port}',String(port)) : prefix);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || /[?#]/.test(prefix) ||
        url.href.length>400 || (version!=='local' && prefix.includes('{port}'))) {
      throw new Error('请检查 local/share-bases.json 中的 '+version+'，填写不含账号、参数和片段的 HTTP(S) 地址。');
    }
  }
  // Compile just the selected profile. Never serve the local settings file.
  return {prefix,port};
}

function campusScene(offline, scene, beta, satellitePath) {
  let bundled = false;
  return {
    name: 'campus-scene',
    configResolved(config) { bundled = config.command === 'build'; },
    resolveId(id) {
      if (id === 'virtual:campus-satellite') return satelliteId;
      if (id === 'virtual:campus-scene') return moduleId;
      if (id === 'virtual:campus-about') return aboutModuleId;
      if (id === 'virtual:campus-beta-notice') return noticeModuleId;
    },
    async load(id) {
      if (id === satelliteId) {
        const file = satellitePath;
        const {size} = await stat(file);
        if (!/\.(jpe?g|png|webp)$/i.test(file)) throw new Error('卫星图必须为 PNG、JPEG 或 WebP。');
        const sidecar = file.slice(0,-extname(file).length) + '.json';
        this.addWatchFile(sidecar);
        const {west,north,east,south,corners,provider} = JSON.parse(await readFile(sidecar,'utf8'));
        if (![west,north,east,south].every(Number.isFinite) || west>=east || south>=north ||
          west < -180 || east > 180 || south < -85 || north > 85 ||
          (corners && (!Array.isArray(corners) || corners.length!==3 ||
            !corners.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite))))) {
          throw new Error('卫星图的经纬度范围无效。');
        }
        // Import only a URL on the web. The portable file must work with no network.
        return `import src from ${JSON.stringify(file+(offline?'?inline':'?no-inline'))};
          export default {src,bytes:${size},provider:${JSON.stringify(provider || '内置卫星影像')},bounds:${JSON.stringify({west,north,east,south,corners})}};`;
      }
      if (id === noticeModuleId) {
        let notice = '';
        if (beta) {
          try { notice = (await readFile(noticeFile,'utf8')).trim(); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        return `export default ${JSON.stringify(beta ? notice || defaultNotice : '')};`;
      }
      if (id === aboutModuleId) {
        this.addWatchFile(aboutFile);
        let about;
        try { about = await readFile(aboutFile,'utf8'); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          about = '像素崴砖是一个由学生维护的山东大学（威海）三维像素校园。';
        }
        return `export default ${JSON.stringify(about)};`;
      }
      if (id !== moduleId) return;
      if (offline) return `export default async () => (${await readFile(scene, 'utf8')});`;
      return `export default async () => {
        ${bundled ? `if (typeof DecompressionStream === 'function') {
          try {
            const packed = await fetch(new URL('scene-grid.json.gz', document.baseURI));
            if (packed.ok && packed.body) {
              const json = packed.body.pipeThrough(new DecompressionStream('gzip'));
              return (${unpackTerrain.toString()})(await new Response(json).json());
            }
          } catch { /* Older deployments and hosts that decode .gz serve the plain JSON too. */ }
        }` : ''}
        const response = await fetch(new URL('scene.json', document.baseURI));
        if (!response.ok) throw new Error('场景加载失败 ' + response.status);
        return response.json();
      };`;
    },
    configureServer(server) {
      server.watcher.add(aboutFile);
      server.middlewares.use('/scene.json', async (_request, response, next) => {
        try {
          const content = await readFile(scene);
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.end(content);
        } catch (error) {
          next(error);
        }
      });
    },
    handleHotUpdate({file,server}) {
      if (normalizePath(file)!==normalizePath(aboutFile)) return;
      const about=server.moduleGraph.getModuleById(aboutModuleId);
      if (about) server.moduleGraph.invalidateModule(about);
      server.ws.send({type:'full-reload'});
      return [];
    },
    async generateBundle() {
      if (offline) return;
      const source = await readFile(scene);
      this.emitFile({ type: 'asset', fileName: 'scene.json', source });
      this.emitFile({ type: 'asset', fileName: 'scene.json.gz', source: gzipSync(source,{level:9}) });
      const wire = JSON.stringify(packTerrain(JSON.parse(source)));
      this.emitFile({ type: 'asset', fileName: 'scene-grid.json.gz', source: gzipSync(wire,{level:9}) });
    },
  };
}

function offlinePage() {
  return {
    name: 'offline-page',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}">`);
      },
    },
  };
}

export default defineConfig(async ({ mode, command }) => {
  const offline = mode === 'offline';
  const beta = mode === 'beta';
  const serverBuild = mode === 'server' || beta;
  const profile = beta ? 'beta' : mode==='server' ? 'online' : 'local';
  const sharing = await shareConfig(profile);
  // A generic static build may also be hosted on an arbitrary public URL.
  if (command==='build' && mode==='production') sharing.staticWeb=true;
  const satellitePath = normalizePath(resolve(process.env.CAMPUS_SATELLITE_PATH || defaultImage));
  const contribution = !offline && (serverBuild || process.env.CAMPUS_ENABLE_API === '1');
  const proxy = contribution ? {
    '/api': { target: 'http://127.0.0.1:' + (process.env.CAMPUS_API_PORT || '4174'), ws: true },
  } : undefined;
  return {
    root,
    base: './',
    define: {
      __CAMPUS_CONTRIBUTION__: JSON.stringify(contribution),
      __CAMPUS_OFFLINE__: JSON.stringify(offline),
      __CAMPUS_SHARE__: JSON.stringify(sharing),
      __CAMPUS_BETA__: JSON.stringify(beta),
    },
    server: { fs: { allow: [root, satellitePath, ...['packages','node_modules'].map((dir) =>
      fileURLToPath(new URL('../../' + dir + '/',import.meta.url))) ] }, proxy },
    preview: { proxy },
    plugins: [campusScene(offline, process.env.CAMPUS_BUILD_SCENE_PATH || defaultScene,beta,satellitePath),
      ...(offline ? [offlinePage(), viteSingleFile()] : [])],
    build: {
      outDir: fileURLToPath(new URL('../../dist/' + (offline || serverBuild ? mode : 'web') + '/', import.meta.url)),
      emptyOutDir: true,
      // Map edits can reuse the browser's cached copy of the rendering engine.
      // Keep the portable build self-contained for file:// use.
      rolldownOptions: offline ? undefined : {
        output: {codeSplitting: {groups: [
          {name: 'three-core', test: /\/three\/build\/three\.core\.js$/, priority: 10},
          {name: 'three-renderer', test: /\/node_modules\/three\//},
        ]}},
      },
      // Debug builds are opt-in. Keep source text out of ordinary deployments.
      sourcemap: !offline && process.env.CAMPUS_DEBUG_MAPS === '1' ? 'hidden' : false,
    },
  };
});
