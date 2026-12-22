// 极简 Streamable-HTTP MCP 客户端（JSON-RPC 2.0），无第三方依赖。
// 支持 JSON 与 SSE 两种响应体；会话 ID 从响应头 Mcp-Session-Id 捕获。

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseRpcBody(text, contentType = '') {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed);
  if (contentType.includes('text/event-stream') || trimmed.includes('data:')) {
    // 取最后一个带 result / error 的 data JSON。
    let last = null;
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        if (obj && (obj.result !== undefined || obj.error !== undefined)) last = obj;
      } catch { /* 忽略不完整的心跳或分片 */ }
    }
    if (last) return last;
  }
  throw new Error(`无法解析 MCP 响应：${trimmed.slice(0, 300)}`);
}

export class McpHttpError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'McpHttpError';
    this.status = status;
    this.body = body;
  }
}

export class McpHttpClient {
  constructor({ name = 'mcp', url, headers = {}, timeoutMs = 45000, maxRetries = 2, retryDelayMs = 700 }) {
    if (!url) throw new Error('McpHttpClient: 缺少 url');
    this.name = name;
    this.url = url;
    this.headers = { ...headers };
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.retryDelayMs = retryDelayMs;
    this.sessionId = null;
    this.nextId = 1;
    this.initialized = false;
  }

  requestHeaders(extra = {}) {
    const h = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...this.headers,
      ...extra,
    };
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    return h;
  }

  async rpc(method, params = {}, { retries = this.maxRetries } = {}) {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, params };
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(this.url, {
          method: 'POST',
          headers: this.requestHeaders(),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const sid = res.headers.get('mcp-session-id');
        if (sid) this.sessionId = sid;
        const text = await res.text();
        if (!res.ok) {
          throw new McpHttpError(`MCP ${this.name} HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status, body: text });
        }
        const msg = parseRpcBody(text, res.headers.get('content-type') || '');
        if (!msg) throw new Error(`MCP ${this.name} 空响应`);
        if (msg.error) throw new McpHttpError(`MCP ${this.name} JSON-RPC 错误: ${JSON.stringify(msg.error).slice(0, 300)}`);
        return msg.result;
      } catch (err) {
        lastErr = err;
        if (attempt < retries) await sleep(this.retryDelayMs * (attempt + 1));
      }
    }
    throw lastErr;
  }

  async notify(method, params = {}) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: this.requestHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new McpHttpError(`MCP ${this.name} notify HTTP ${res.status}`);
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    // 通知通常 202/204，无需解析 body。
    await res.text().catch(() => {});
  }

  async initialize({ clientName = 'q1-risk-radar-data', clientVersion = '1.0.0' } = {}) {
    const result = await this.rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: clientName, version: clientVersion },
    });
    await this.notify('notifications/initialized');
    this.initialized = true;
    this.serverInfo = result?.serverInfo || null;
    this.protocolVersion = result?.protocolVersion || null;
    return result;
  }

  async listTools() {
    if (!this.initialized) await this.initialize();
    const result = await this.rpc('tools/list', {});
    return result?.tools || [];
  }

  async callTool(name, args = {}) {
    if (!this.initialized) await this.initialize();
    const result = await this.rpc('tools/call', { name, arguments: args });
    const content = result?.content || [];
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    return {
      isError: !!result?.isError,
      content,
      text,
      structuredContent: result?.structuredContent ?? null,
    };
  }
}
