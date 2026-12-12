/**
 * 本地 / Docker / 自建服务器安全原子更新器（仅限 Node.js 服务端使用，严禁被 Edge Worker 引入）
 */

import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const BACKUP_TARGETS = [
  '.workshop-workspace.local.json',
  '.workshop-workspace.local.json.bak',
  '.workshop-config.local.json',
  'notion-snapshot.json'
];

async function copyDirRecursive(srcDir, destDir) {
  let count = 0;
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await fs.mkdir(destPath, { recursive: true });
      count += await copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.mkdir(destDir, { recursive: true });
      await fs.copyFile(srcPath, destPath);
      await fs.chmod(destPath, 0o600).catch(() => {});
      count += 1;
    }
  }
  return count;
}

function formatBackupStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

async function execCmd(cmd, args, { cwd, timeout = 120_000, env } = {}) {
  const { stdout, stderr } = await execFileAsync(cmd, args, {
    cwd,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    ...(env ? { env } : {})
  });
  return {
    stdout: String(stdout || '').trim(),
    stderr: String(stderr || '').trim()
  };
}

/**
 * 更新前备份本地数据文件（工作区、运行时配置、离线快照），保留最近 maxKeep 份
 */
export async function backupLocalData(dataDir, { maxKeep = 5 } = {}) {
  if (!dataDir) return { backupDir: null, copiedFiles: [] };
  const backupsRoot = path.join(dataDir, 'backups');
  await fs.mkdir(backupsRoot, { recursive: true });

  const baseName = `pre-update-${formatBackupStamp()}`;
  let backupDir = path.join(backupsRoot, baseName);
  let suffix = 1;
  while (fsSync.existsSync(backupDir)) {
    backupDir = path.join(backupsRoot, `${baseName}-${suffix}`);
    suffix += 1;
  }

  const copiedFiles = [];
  for (const fileName of BACKUP_TARGETS) {
    const srcPath = path.join(dataDir, fileName);
    if (!fsSync.existsSync(srcPath)) continue;
    await fs.mkdir(backupDir, { recursive: true });
    const destPath = path.join(backupDir, fileName);
    await fs.copyFile(srcPath, destPath);
    await fs.chmod(destPath, 0o600).catch(() => {});
    copiedFiles.push(fileName);
  }

  let copiedMediaCount = 0;
  const mediaSrcDir = path.join(dataDir, 'media');
  if (fsSync.existsSync(mediaSrcDir)) {
    copiedMediaCount = await copyDirRecursive(mediaSrcDir, path.join(backupDir, 'media')).catch(() => 0);
    if (copiedMediaCount > 0) {
      copiedFiles.push('media/');
    }
  }

  if (copiedFiles.length === 0) {
    backupDir = null;
  }

  try {
    const entries = await fs.readdir(backupsRoot, { withFileTypes: true });
    const dirs = entries
      .filter((e) => e.isDirectory() && e.name.startsWith('pre-update-'))
      .map((e) => e.name)
      .sort()
      .reverse();
    for (const stale of dirs.slice(Math.max(1, maxKeep))) {
      await fs.rm(path.join(backupsRoot, stale), { recursive: true, force: true });
    }
  } catch {
    // 清理旧备份失败不阻断更新
  }

  return { backupDir, copiedFiles, copiedMediaCount };
}

function detectDocker(env = process.env) {
  if (env?.DOCKER_CONTAINER === '1') return true;
  try {
    return fsSync.existsSync('/.dockerenv');
  } catch {
    return false;
  }
}

export function isManagedRuntime(env = process.env) {
  return Boolean(
    detectDocker(env) || env?.PM2_HOME || env?.INVOCATION_ID || env?.RESTART_ON_EXIT === '1'
  );
}

/**
 * 创建绑定位仓库根目录与数据目录的本地原子更新器
 */
export function createLocalUpdater({
  repoDir,
  dataDir,
  env = process.env,
  onRequestRestart = null
} = {}) {
  let inProgress = false;

  async function readPackageVersion() {
    try {
      const raw = await fs.readFile(path.join(repoDir, 'package.json'), 'utf8');
      const pkg = JSON.parse(raw);
      return pkg?.version ? String(pkg.version) : null;
    } catch {
      return null;
    }
  }

  async function runTestSuite() {
    const testDir = path.join(repoDir, 'test');
    let files = [];
    try {
      const entries = await fs.readdir(testDir);
      files = entries
        .filter((name) => name.endsWith('.test.mjs'))
        .sort()
        .map((name) => path.join('test', name));
    } catch {
      return { ok: true, output: 'No test files found' };
    }
    if (files.length === 0) return { ok: true, output: 'No test files found' };

    try {
      const testEnv = { ...process.env, ...(env || {}) };
      delete testEnv.NODE_TEST_CONTEXT;
      const res = await execCmd(process.execPath, ['--test', ...files], {
        cwd: repoDir,
        timeout: 180_000,
        env: testEnv
      });
      return { ok: true, output: res.stdout };
    } catch (err) {
      return {
        ok: false,
        output: [err?.stdout, err?.stderr, err?.message].filter(Boolean).join('\n')
      };
    }
  }

  async function getCapabilities() {
    const isDocker = detectDocker(env);
    const managedProcess = isManagedRuntime(env);
    const disabled = env?.DISABLE_SELF_UPDATE === '1';

    let hasGit = false;
    let branch = '';
    let commit = '';
    let dirty = false;
    let dirtyFiles = [];
    let reason = '';

    try {
      const res = await execCmd('git', ['rev-parse', '--is-inside-work-tree'], { cwd: repoDir, timeout: 5000 });
      hasGit = res.stdout === 'true';
    } catch {
      hasGit = false;
    }

    if (hasGit) {
      try {
        branch = (await execCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, timeout: 5000 }))
          .stdout;
        commit = (await execCmd('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir, timeout: 5000 })).stdout;
        const st = await execCmd('git', ['status', '--porcelain', '--', '.'], { cwd: repoDir, timeout: 5000 });
        dirtyFiles = st.stdout
          ? st.stdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
          : [];
        dirty = dirtyFiles.length > 0;
      } catch (err) {
        reason = err?.message || '读取 Git 状态失败';
      }
    } else {
      reason = isDocker
        ? '当前镜像或挂载目录未包含 .git 仓库，请在宿主机拉取最新镜像或源码后重启容器'
        : '当前目录不是 Git 仓库（可能通过压缩包解压），请使用 Git 克隆或下载新版 ZIP 覆盖';
    }

    if (disabled) {
      reason = '管理员已通过 DISABLE_SELF_UPDATE=1 禁用网页端自更新';
    } else if (hasGit && branch === 'HEAD') {
      reason = '当前处于游离 HEAD（Detached HEAD），请先切换到 main 分支后再执行自动更新';
    } else if (dirty) {
      reason = '检测到工作区存在未提交的本地代码改动，为防覆盖已阻止自动拉取';
    }

    const canSelfUpdate = Boolean(!disabled && hasGit && branch && branch !== 'HEAD' && !dirty);

    return {
      supported: true,
      isDocker,
      managedProcess,
      disabled,
      hasGit,
      branch,
      commit,
      dirty,
      dirtyFiles: dirtyFiles.slice(0, 8),
      canSelfUpdate,
      canRestart: typeof onRequestRestart === 'function',
      inProgress,
      reason
    };
  }

  async function applyUpdate({ runTests = true, restart = false, remote = 'origin' } = {}) {
    if (inProgress) {
      return { ok: false, status: 409, error: '已有更新任务正在执行，请稍后再试' };
    }

    inProgress = true;
    try {
      const caps = await getCapabilities();
      if (!caps.canSelfUpdate) {
        return {
          ok: false,
          status: 400,
          error: caps.reason || '当前环境不支持直接拉取更新'
        };
      }

      const prevHead = (await execCmd('git', ['rev-parse', 'HEAD'], { cwd: repoDir })).stdout;
      const backup = await backupLocalData(dataDir);

      try {
        await execCmd('git', ['fetch', '--tags', remote], { cwd: repoDir, timeout: 60_000 });
      } catch (err) {
        return {
          ok: false,
          status: 502,
          prevHead,
          backupDir: backup.backupDir,
          error: `拉取远程仓库失败：${err?.stderr || err?.message || '请检查网络与代理设置'}`
        };
      }

      let behindCount = 0;
      try {
        const revList = await execCmd('git', ['rev-list', '--count', `HEAD..${remote}/${caps.branch}`], {
          cwd: repoDir,
          timeout: 10_000
        });
        behindCount = Number(revList.stdout) || 0;
      } catch (err) {
        return {
          ok: false,
          status: 400,
          prevHead,
          backupDir: backup.backupDir,
          error: `未能找到远端跟踪分支 ${remote}/${caps.branch}：${err?.stderr || err?.message}`
        };
      }

      if (behindCount === 0) {
        return {
          ok: true,
          updated: false,
          prevHead,
          nextHead: prevHead,
          newVersion: await readPackageVersion(),
          backupDir: backup.backupDir,
          copiedBackupFiles: backup.copiedFiles,
          restarting: false,
          message: '当前代码已与远程仓库同步，无需拉取'
        };
      }

      try {
        await execCmd('git', ['pull', '--ff-only', remote, caps.branch], {
          cwd: repoDir,
          timeout: 60_000
        });
      } catch (err) {
        return {
          ok: false,
          status: 409,
          prevHead,
          backupDir: backup.backupDir,
          error: `Fast-forward 合并失败（本地与远端分支存在分叉）：${err?.stderr || err?.message}`
        };
      }

      const nextHead = (await execCmd('git', ['rev-parse', 'HEAD'], { cwd: repoDir })).stdout;

      if (runTests) {
        const testRes = await runTestSuite();
        if (!testRes.ok) {
          await execCmd('git', ['reset', '--hard', prevHead], { cwd: repoDir, timeout: 30_000 });
          return {
            ok: false,
            status: 500,
            rolledBack: true,
            prevHead,
            nextHead: prevHead,
            backupDir: backup.backupDir,
            error: '新版本自动化测试未通过，已自动回滚至原版本',
            testOutput: testRes.output.slice(-1500)
          };
        }
      }

      const newVersion = await readPackageVersion();
      const willRestart = Boolean(restart && typeof onRequestRestart === 'function');
      if (willRestart) {
        onRequestRestart();
      }

      return {
        ok: true,
        updated: true,
        prevHead,
        nextHead,
        prevShort: prevHead.slice(0, 7),
        nextShort: nextHead.slice(0, 7),
        newVersion,
        backupDir: backup.backupDir,
        copiedBackupFiles: backup.copiedFiles,
        restarting: willRestart,
        message: willRestart
          ? `已更新至 v${newVersion || nextHead.slice(0, 7)}（已备份本地数据），服务正在自动重启…`
          : `已成功更新至 v${newVersion || nextHead.slice(0, 7)}`
      };
    } finally {
      inProgress = false;
    }
  }

  return {
    getCapabilities,
    applyUpdate
  };
}
