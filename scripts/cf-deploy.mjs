/**
 * Cloudflare Workers 无泄漏部署脚本（Workers Builds / GitHub Actions / 本地通用）
 * 在构建期注入账号 ID、KV / D1 / R2 绑定与自定义域名，不在公开仓库提交任何私密 ID。
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '..');

/**
 * 词法级剥离 JSONC 注释（保留字符串内部的 // 与 /*）及尾随逗号
 */
export function stripJsonComments(raw) {
  const input = String(raw || '');
  let out = '';
  let inStr = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

/**
 * 基于公开 wrangler.jsonc 与运行环境变量合成完整部署配置（纯函数，便于测试）
 */
export function buildCfDeployConfig(baseConfig = {}, env = process.env) {
  const cfg = JSON.parse(JSON.stringify(baseConfig || {}));
  delete cfg.$schema;

  const clean = (k) => String(env?.[k] ?? '').trim();

  if (clean('CF_WORKER_NAME')) cfg.name = clean('CF_WORKER_NAME');
  if (clean('CF_ACCOUNT_ID')) cfg.account_id = clean('CF_ACCOUNT_ID');

  if (clean('CF_KV_ID')) {
    cfg.kv_namespaces = [{ binding: 'WORKSHOP_KV', id: clean('CF_KV_ID') }];
  }

  if (clean('CF_D1_ID')) {
    cfg.d1_databases = [
      {
        binding: 'WORKSHOP_DB',
        database_name: clean('CF_D1_NAME') || 'novel-card-workshop-db',
        database_id: clean('CF_D1_ID')
      }
    ];
  }

  if (clean('CF_R2_BUCKET')) {
    cfg.r2_buckets = [{ binding: 'WORKSHOP_R2', bucket_name: clean('CF_R2_BUCKET') }];
  }

  const domain = clean('CF_CUSTOM_DOMAIN');
  if (domain) {
    cfg.workers_dev = clean('CF_WORKERS_DEV') === '1';
    cfg.preview_urls = clean('CF_WORKERS_DEV') === '1';
    cfg.routes = [{ pattern: domain, custom_domain: true }];
  }

  return cfg;
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const basePath = path.join(repoDir, 'wrangler.jsonc');
  const baseRaw = fs.readFileSync(basePath, 'utf8');
  const baseConfig = JSON.parse(stripJsonComments(baseRaw));
  const deployConfig = buildCfDeployConfig(baseConfig, process.env);

  if (dryRun) {
    console.log(JSON.stringify(deployConfig, null, 2));
    return;
  }

  const tmpRelPath = '.wrangler.ci.tmp.jsonc';
  const tmpFullPath = path.join(repoDir, tmpRelPath);
  try {
    fs.writeFileSync(tmpFullPath, `${JSON.stringify(deployConfig, null, 2)}\n`, 'utf8');
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'cmd.exe' : 'npx';
    const args = isWin
      ? ['/d', '/s', '/c', 'npx', '--yes', 'wrangler', 'deploy', '-c', tmpRelPath, '--keep-vars']
      : ['--yes', 'wrangler', 'deploy', '-c', tmpRelPath, '--keep-vars'];
    const result = spawnSync(cmd, args, {
      cwd: repoDir,
      stdio: 'inherit'
    });
    if (result.error) {
      throw result.error;
    }
    if (typeof result.status === 'number' && result.status !== 0) {
      process.exitCode = result.status;
    }
  } finally {
    fs.rmSync(tmpFullPath, { force: true });
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  main();
}
