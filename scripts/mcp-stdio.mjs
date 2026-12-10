#!/usr/bin/env node
/**
 * 本地 Stdio MCP 桥接脚本（零外部依赖，将 stdio JSON-RPC 转发到任意卡片工坊部署的 POST /api/mcp）
 *
 * 用法示例：
 *   node scripts/mcp-stdio.mjs --url https://novel.cosmostom.com/api/mcp --token cw_ag_xxx
 *   WORKSHOP_MCP_URL=http://127.0.0.1:4173/api/mcp WORKSHOP_AGENT_TOKEN=cw_ag_xxx node scripts/mcp-stdio.mjs
 */

import readline from 'node:readline';

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const cur = argv[i];
    if (cur === '--url' && argv[i + 1]) {
      args.url = argv[i + 1];
      i += 1;
    } else if (cur.startsWith('--url=')) {
      args.url = cur.slice('--url='.length);
    } else if (cur === '--token' && argv[i + 1]) {
      args.token = argv[i + 1];
      i += 1;
    } else if (cur.startsWith('--token=')) {
      args.token = cur.slice('--token='.length);
    }
  }
  return args;
}

const cli = parseCliArgs(process.argv.slice(2));
const endpointUrl = String(cli.url || process.env.WORKSHOP_MCP_URL || 'http://127.0.0.1:4173/api/mcp').trim();
const bearerToken = String(cli.token || process.env.WORKSHOP_AGENT_TOKEN || '').trim();

if (!bearerToken) {
  process.stderr.write(
    '缺少 Agent Token，请传入 --token cw_ag_... 或设置环境变量 WORKSHOP_AGENT_TOKEN。\n'
  );
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

let queue = Promise.resolve();

async function forwardLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msgId = null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && !Array.isArray(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'id')) {
      msgId = parsed.id;
    }
  } catch {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`
    );
    return;
  }

  try {
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${bearerToken}`
      },
      body: trimmed
    });

    if (res.status === 202 || res.status === 204) {
      return;
    }

    const text = await res.text();
    if (!text.trim()) return;

    if (!res.ok) {
      if (msgId !== null) {
        let errMsg = `HTTP ${res.status}`;
        try {
          const errJson = JSON.parse(text);
          if (errJson?.error && typeof errJson.error === 'string') errMsg = errJson.error;
          else if (errJson?.error?.message) {
            process.stdout.write(`${text.trim()}\n`);
            return;
          }
        } catch {
          errMsg = text.trim() || errMsg;
        }
        process.stdout.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: msgId, error: { code: -32000, message: errMsg } })}\n`
        );
      }
      return;
    }

    process.stdout.write(`${text.trim()}\n`);
  } catch (err) {
    if (msgId !== null) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: msgId,
          error: { code: -32000, message: err?.message || '连接远程 MCP 服务失败' }
        })}\n`
      );
    }
  }
}

rl.on('line', (line) => {
  queue = queue.then(() => forwardLine(line));
});

rl.on('close', async () => {
  await queue;
  process.exit(0);
});
