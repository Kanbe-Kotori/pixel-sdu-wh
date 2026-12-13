import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { packTerrain, unpackTerrain } from './scene-transfer.mjs';
import { defineConfig,normalizePath } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = fileURLToPath(new URL('./', import.meta.url));
const defaultScene = fileURLToPath(new URL('../../data/generated/scene.json', import.meta.url));
const moduleId = '\0virtual:campus-scene';
const aboutModuleId = '\0virtual:campus-about';
const aboutFile = fileURLToPath(new URL('../../local/about.txt',import.meta.url));
const noticeModuleId = '\0virtual:campus-beta-notice';
const noticeFile = fileURLToPath(new URL('../../local/beta-notice.txt',import.meta.url));
const defaultNotice = [
  '手机端现在用左下角摇杆移动，步行时推到底可以跑步。飞无人机时，摇杆控制水平飞行，右侧按钮调高度。拖动画面可以转动镜头。',
  '无人机飞行赛现有两条赛道，各自计榜。新增的「简易 · 双湖巡游」有 9 道宽检查环，可以自动升空并低速平飞。「挑战 · 环校园」有 34 道检查环，途中要穿过拱廊和门洞。',
  '从左侧导览传送到「南校门」，走近飞行领航员，点击对话提示或按 F。选择赛道，等倒计时结束后出发。',
  '账号、聊天和飞行成绩保存在本次部署的本地数据库里，下次版本更新时会清空。',
  '像素崴砖目前处于早期删档内测，校园建模和玩法仍在完善。网页投稿暂未开放，欢迎通过右上角「关于」加入 QQ 群交流，或在 GitHub 提交 PR。',
].join('\n\n');

function campusScene(offline, scene, beta) {
  let bundled = false;
  return {
    name: 'campus-scene',
    configResolved(config) { bundled = config.command === 'build'; },
    resolveId(id) {
      if (id === 'virtual:campus-scene') return moduleId;
      if (id === 'virtual:campus-about') return aboutModuleId;
      if (id === 'virtual:campus-beta-notice') return noticeModuleId;
    },
    async load(id) {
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
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}">`)
          .replace(/<a\b([^>]*?)\s+href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (_tag, before, href, after, label) =>
            href.startsWith('https:') ? `<span title="${href}">${label}</span>` : `<span${before}${after}>${label}</span>`);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  const beta = mode === 'beta';
  const serverBuild = mode === 'server' || beta;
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
      __CAMPUS_BETA__: JSON.stringify(beta),
    },
    server: { fs: { allow: [root, ...['packages','node_modules'].map((dir) =>
      fileURLToPath(new URL('../../' + dir + '/',import.meta.url))) ] }, proxy },
    preview: { proxy },
    plugins: [campusScene(offline, process.env.CAMPUS_BUILD_SCENE_PATH || defaultScene,beta),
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
