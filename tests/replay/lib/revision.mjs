import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from './paths.mjs';

const git = (args) =>
  execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim();

export function gitState() {
  try {
    return {
      commit: git(['rev-parse', 'HEAD']),
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
      dirtyFiles: git(['status', '--porcelain']).split('\n').filter(Boolean)
        .length,
    };
  } catch {
    return { commit: 'unknown', branch: 'unknown', dirtyFiles: -1 };
  }
}
