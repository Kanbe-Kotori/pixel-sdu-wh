import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig,normalizePath } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = fileURLToPath(new URL('./', import.meta.url));
const defaultScene = fileURLToPath(new URL('../../data/generated/scene.json', import.meta.url));
const moduleId = '\0virtual:campus-scene';
const aboutModuleId = '\0virtual:campus-about';
const aboutFile = fileURLToPath(new URL('../../local/about.txt',import.meta.url));
const noticeModuleId = '\0virtual:campus-beta-notice';
const noticeFile = fileURLToPath(new URL('../../local/beta-notice.txt',import.meta.url));
const defaultNotice = '当前为早期删档内测版。账号和聊天消息仅在本次服务运行期间存于内存，服务重启后会全部清空。\n\n反馈功能暂未开放。请点击右上角「关于」加入 QQ 群反馈，或在 GitHub 提交 PR。';

function campusScene(offline, scene, beta) {
  return {
    name: 'campus-scene',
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
      if (!offline) this.emitFile({ type: 'asset', fileName: 'scene.json', source: await readFile(scene) });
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
    },
  };
});
