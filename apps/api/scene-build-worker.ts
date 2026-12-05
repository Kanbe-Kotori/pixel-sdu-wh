import type { CampusScene } from '../../packages/contracts/scene.ts';
import type { SceneChange } from '../../packages/contracts/publication.ts';
import { buildRevision } from './scene-build.ts';

process.once('message', (message: { base: CampusScene; change: SceneChange }) => {
  try {
    process.send!({ result: buildRevision(message.base,message.change) });
  } catch (error) {
    process.send!({ error: error instanceof Error ? error.message : '草稿构建失败。' });
  }
});
