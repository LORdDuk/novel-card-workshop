/**
 * 本地 / 自建服务器 CLI 一键检查与原子更新脚本（npm run update）
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalUpdater } from '../lib/local-updater.mjs';
import { APP_VERSION, checkLatestRelease } from '../lib/updater.mjs';
import { resolveServerPaths } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '..');

function parseCliArgs(argv) {
  const args = {
    checkOnly: false,
    runTests: true,
    remote: 'origin',
    dataDir: null
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--check') {
      args.checkOnly = true;
    } else if (token === '--no-test') {
      args.runTests = false;
    } else if (token === '--remote' && argv[i + 1]) {
      args.remote = argv[i + 1];
      i += 1;
    } else if (token === '--data-dir' && argv[i + 1]) {
      args.dataDir = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const env = opts.dataDir ? { ...process.env, DATA_DIR: opts.dataDir } : process.env;
  const paths = resolveServerPaths(env);
  const updater = createLocalUpdater({ repoDir, dataDir: paths.dataDir, env });

  const [caps, release] = await Promise.all([
    updater.getCapabilities(),
    checkLatestRelease({ currentVersion: APP_VERSION, force: true })
  ]);

  console.log(`\n🎴 小说卡片工坊 · 本地更新器`);
  console.log(`   当前版本：v${APP_VERSION}${caps.commit ? ` (${caps.branch}@${caps.commit})` : ''}`);
  console.log(`   数据目录：${paths.dataDir}`);
  if (release.ok) {
    console.log(
      `   最新正式版：${release.tagName}${release.hasUpdate ? '（发现新版本）' : '（已是最新）'}`
    );
  } else {
    console.log(`   GitHub 检查：${release.error}`);
  }

  if (opts.checkOnly) {
    if (!caps.canSelfUpdate && caps.reason) {
      console.log(`   环境提示：${caps.reason}`);
    }
    return;
  }

  if (!caps.canSelfUpdate) {
    console.error(`\n❌ 无法执行本地更新：${caps.reason}`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n⏳ 正在备份本地数据并从 ${opts.remote}/${caps.branch} 拉取更新…`);
  const result = await updater.applyUpdate({
    runTests: opts.runTests,
    restart: false,
    remote: opts.remote
  });

  if (!result.ok) {
    console.error(`\n❌ ${result.error}`);
    if (result.rolledBack) {
      console.error(`   已回滚至原提交：${result.prevHead}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`\n✅ ${result.message}`);
  if (result.backupDir) {
    console.log(`   本地数据已安全备份至：${result.backupDir}`);
  }
  if (result.updated) {
    console.log(`   提示：请重新启动 node server.mjs（或 docker compose restart）使新版生效。`);
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  await main();
}
