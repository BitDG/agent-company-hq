#!/usr/bin/env node
// [Paperclip 插件零依赖生命周期 Worker] 显式 .mjs ESM 模块，仅应答显式注册的 JSON-RPC 2.0 生命周期探针，不执行任何写操作
import readline from 'node:readline';

const reply = (id, result) => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
};

const fail = (id, code, message) => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
};

const handlers = new Map([
  [
    'initialize',
    () => ({
      ok: true,
      supportedMethods: ['health', 'shutdown'],
    }),
  ],
  [
    'health',
    () => ({
      status: 'ok',
      message: 'OPC 38F Kairo Office plugin is strictly read-only UI',
    }),
  ],
  [
    'shutdown',
    () => {
      setImmediate(() => process.exit(0));
      return null;
    },
  ],
]);

export function handleLine(line) {
  if (!line || !line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    fail(null, -32700, 'Parse error');
    return;
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    const reqId = msg && typeof msg === 'object' && !Array.isArray(msg) && msg.id !== undefined ? msg.id : null;
    fail(reqId, -32600, 'Invalid Request');
    return;
  }
  if (msg.id === undefined || msg.id === null) return;
  const fn = handlers.get(msg.method);
  if (!fn) {
    fail(msg.id, -32601, `Unknown method: ${msg.method}`);
    return;
  }
  try {
    reply(msg.id, fn(msg.params));
  } catch (err) {
    fail(msg.id, -32603, String((err && err.message) || err));
  }
}

readline
  .createInterface({ input: process.stdin })
  .on('line', handleLine)
  .on('close', () => process.exit(0));
