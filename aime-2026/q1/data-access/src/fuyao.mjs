// 扶摇金融数据（同花顺）适配器：REST + 托管 MCP。
// 文档：https://fuyao.aicubes.cn/docs/   REST 基址：https://fuyao.aicubes.cn
import { McpHttpClient } from './mcp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class FuyaoApiError extends Error {
  constructor(message, { status, code, body } = {}) {
    super(message);
    this.name = 'FuyaoApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export const FUYAO_BASE = process.env.FUYAO_BASE_URL || 'https://fuyao.aicubes.cn';
export const FUYAO_MCP_SERVICES = ['a-share', 'a-share-index', 'fund', 'futures', 'options', 'meta'];

export class FuyaoClient {
  constructor({ apiKey, baseUrl = FUYAO_BASE, timeoutMs = 30000, maxRetries = 2 }) {
    if (!apiKey) throw new Error('FuyaoClient: 缺少 apiKey');
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.mcpClients = new Map();
  }

  #buildUrl(path, params = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, String(v));
    }
    return url;
  }

  /** GET REST 接口，返回 {data, code, msg, meta}。自动重试网络错误/5xx/429。 */
  async rest(path, params = {}, { retries = this.maxRetries } = {}) {
    const url = this.#buildUrl(path, params);
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const startedAt = Date.now();
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { 'X-api-key': this.apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const text = await res.text();
        let body;
        try { body = JSON.parse(text); } catch { body = text; }
        if (!res.ok) {
          const code = typeof body === 'object' ? body?.code : undefined;
          const retryable = res.status === 429 || res.status >= 500;
          const err = new FuyaoApiError(`扶摇 REST ${path} HTTP ${res.status} code=${code ?? '?'}`, { status: res.status, code, body: text.slice(0, 400) });
          err.retryable = retryable;
          throw err;
        }
        if (body && typeof body === 'object' && typeof body.code === 'number' && body.code !== 0) {
          const err = new FuyaoApiError(`扶摇 REST ${path} code=${body.code}: ${body.msg ?? body.message ?? ''}`, { status: res.status, code: body.code, body: text.slice(0, 400) });
          // 4001 = 限流/额度类错误，允许退避重试
          err.retryable = body.code === 4001;
          throw err;
        }
        return { ...(body && typeof body === 'object' ? body : { data: body }), __httpStatus: res.status, __durationMs: Date.now() - startedAt };
      } catch (err) {
        lastErr = err;
        const retryable = err.retryable ?? true;
        if (attempt < retries && retryable) {
          await sleep(700 * (attempt + 1));
          continue;
        }
        break;
      }
    }
    throw lastErr;
  }

  async snapshot(codes) {
    return this.rest('/api/a-share/prices/snapshot', { thscodes: codes.join(',') });
  }

  async valuations(codes) {
    return this.rest('/api/a-share/valuations/snapshot', { thscodes: codes.join(',') });
  }

  async tradingDays(startDate, endDate) {
    return this.rest('/api/a-share/calendar/trading-days', { start_date: startDate, end_date: endDate });
  }

  async hotStockList({ period = 'day', limit = 30 } = {}) {
    return this.rest('/api/a-share/special-data/hot-stock-list', { period, limit });
  }

  async limitUpPool({ dateMs, page = 1, size = 50, sortField = 'last_price', sortDir = 'desc' } = {}) {
    return this.rest('/api/a-share/special-data/limit-up-pool', {
      date_ms: dateMs, page, size, sort_field: sortField, sort_dir: sortDir,
    });
  }

  async limitDownPool({ dateMs, page = 1, size = 50 } = {}) {
    return this.rest('/api/a-share/special-data/limit-down-pool', { date_ms: dateMs, page, size });
  }

  async dragonTigerList({ date, boardType = 'all' } = {}) {
    return this.rest('/api/a-share/special-data/dragon-tiger-list', { date, board_type: boardType });
  }

  async anomalyAnalysisList({ tagCodes } = {}) {
    return this.rest('/api/a-share/special-data/anomaly-analysis-list', { tag_codes: tagCodes });
  }

  /** 获取（并缓存）某个托管 MCP 服务的客户端。 */
  mcp(service = 'a-share') {
    if (!FUYAO_MCP_SERVICES.includes(service)) throw new Error(`未知扶摇 MCP 服务: ${service}`);
    if (!this.mcpClients.has(service)) {
      this.mcpClients.set(service, new McpHttpClient({
        name: `fuyao-${service}`,
        url: `${this.baseUrl}/mcp/${service}`,
        headers: { 'X-api-key': this.apiKey },
        timeoutMs: this.timeoutMs,
        maxRetries: this.maxRetries,
      }));
    }
    return this.mcpClients.get(service);
  }

  async mcpTools(service = 'a-share') {
    return this.mcp(service).listTools();
  }

  async mcpCall(service, name, args = {}) {
    return this.mcp(service).callTool(name, args);
  }

  /** 调用 MCP 工具并解开 JSON 文本，校验 code=0。 */
  async mcpJson(service, name, args = {}) {
    const r = await this.mcpCall(service, name, args);
    if (r.isError) throw new FuyaoApiError(`扶摇 MCP ${name} isError: ${r.text.slice(0, 200)}`);
    let body;
    try { body = JSON.parse(r.text); } catch { body = r.text; }
    if (body && typeof body === 'object' && body.code !== undefined && body.code !== 0) {
      throw new FuyaoApiError(`扶摇 MCP ${name} code=${body.code}: ${body.message ?? ''}`, { code: body.code });
    }
    return body;
  }
}
