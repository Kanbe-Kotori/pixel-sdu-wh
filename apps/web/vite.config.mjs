import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig,normalizePath } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = fileURLToPath(new URL('./', import.meta.url));
const defaultScene = fileURLToPath(new URL('../../data/generated/scene.json', import.meta.url));
const moduleId = '\0virtual:campus-scene';
const aboutModuleId = '\0virtual:campus-about';
const aboutFile = fileURLToPath(new URL('../../local/about.txt',import.meta.url));

function campusScene(offline, scene) {
  return {
    name: 'campus-scene',
    resolveId(id) {
      if (id === 'virtual:campus-scene') return moduleId;
      if (id === 'virtual:campus-about') return aboutModuleId;
    },
    async load(id) {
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
        return html
          .replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}">`)
          .replace(/<a\b([^>]*?)\s+href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (_tag, before, href, after, label) =>
            href.startsWith('https:') ? `<span title="${href}">${label}</span>` : `<span${before}${after}>${label}</span>`);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const offline = mode === 'offline';
  const serverBuild = mode === 'server';
  const contribution = !offline && (serverBuild || process.env.CAMPUS_ENABLE_API === '1');
  const proxy = contribution ? {
    '/api': { target: 'http://127.0.0.1:' + (process.env.CAMPUS_API_PORT || '4174'), ws: true },
  } : undefined;
  return {
    root,
    base: './',
    define: { __CAMPUS_CONTRIBUTION__: JSON.stringify(contribution), __CAMPUS_OFFLINE__: JSON.stringify(offline) },
    server: { fs: { allow: [root, ...['packages','node_modules'].map((dir) =>
      fileURLToPath(new URL('../../' + dir + '/',import.meta.url))) ] }, proxy },
    preview: { proxy },
    plugins: [campusScene(offline, process.env.CAMPUS_BUILD_SCENE_PATH || defaultScene), ...(offline ? [offlinePage(), viteSingleFile()] : [])],
    build: {
      outDir: fileURLToPath(new URL(offline ? '../../dist/offline/' : serverBuild ? '../../dist/server/' : '../../dist/web/', import.meta.url)),
      emptyOutDir: true,
    },
  };
});
