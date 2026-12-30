// [零依赖外部接入 SDK · Node.js 18+ ESM] 适配 Vercel AI SDK / Mastra / OpenClaw / 自定义 Node Agent 团队
// License: MIT

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export class AgentHQReporter {
  constructor(options = {}) {
    this.endpoints = options.endpoint
      ? [options.endpoint.replace(/\/+$/, '')]
      : [
          (process.env.AGENT_HQ_URL || 'http://127.0.0.1:4330').replace(/\/+$/, ''),
          'http://127.0.0.1:4329',
        ];
    this.feedsDir =
      options.feedsDir || path.join(os.homedir(), '.agent-company-hq', 'feeds');
    this.token = options.token ?? (process.env.AGENT_HQ_INGEST_TOKEN || '').trim();
    this.timeoutMs = options.timeoutMs ?? 1500;
    this.fallbackToFileFeed = options.fallbackToFileFeed ?? true;
  }

  async _postJson(route, payload) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    for (const base of this.endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const resp = await fetch(`${base}${route}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (resp.ok) return true;
      } catch {
        // 尝试下一端点或降级到零端口文件投递
      } finally {
        clearTimeout(timer);
      }
    }
    return false;
  }

  async _writeFeedFile(stem, payload) {
    await fs.mkdir(this.feedsDir, { recursive: true });
    const safe = stem.replace(/[^A-Za-z0-9_.-]/g, '-');
    const target = path.join(this.feedsDir, `${safe}.json`);
    const tmp = path.join(this.feedsDir, `.${safe}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmp, target);
    return target;
  }

  async heartbeat(event) {
    const payload = {
      room: 'main_hall',
      engine: 'custom_push',
      workState: 'active',
      ttlSeconds: 300,
      updatedAt: new Date().toISOString(),
      ...event,
    };
    if (await this._postJson('/api/v1/heartbeat', payload)) {
      return 'http';
    }
    if (this.fallbackToFileFeed) {
      payload.engine = 'json_feed';
      await this._writeFeedFile(`agent-${payload.agentId || payload.id}`, payload);
      return 'json_feed';
    }
    return 'dropped';
  }

  async pushTeam({ source = 'node-sdk', agents = [], spawnLinks = [] }) {
    const payload = {
      source,
      engine: 'custom_push',
      updatedAt: new Date().toISOString(),
      agents,
      spawnLinks,
    };
    if (await this._postJson('/api/v1/snapshot/push', payload)) {
      return 'http';
    }
    if (this.fallbackToFileFeed) {
      payload.engine = 'json_feed';
      await this._writeFeedFile(`team-${source}`, payload);
      return 'json_feed';
    }
    return 'dropped';
  }
}
