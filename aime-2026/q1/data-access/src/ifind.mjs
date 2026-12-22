// 同花顺 iFinD MCP 适配器（Streamable HTTP + JSON-RPC）。
// 端点：https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp
// 鉴权：Authorization: <token>
import { McpHttpClient } from './mcp.mjs';

export const IFIND_MCP_URL = 'https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp';

export class IfindMcpError extends Error {
  constructor(message, { code, subCode, subMsg } = {}) {
    super(message);
    this.name = 'IfindMcpError';
    this.code = code;
    this.subCode = subCode;
    this.subMsg = subMsg;
  }
}

function parseMaybeJson(value, maxDepth = 4) {
  let out = value;
  for (let i = 0; i < maxDepth && typeof out === 'string'; i++) {
    const s = out.trim();
    if (!(s.startsWith('{') || s.startsWith('['))) break;
    try { out = JSON.parse(s); } catch { break; }
  }
  return out;
}

export class IfindClient {
  constructor({ token, url = IFIND_MCP_URL, timeoutMs = 60000, maxRetries = 2, retryDelayMs = 2500 }) {
    if (!token) throw new Error('IfindClient: 缺少 token');
    this.url = url;
    this.token = token;
    this.client = new McpHttpClient({
      name: 'ifind',
      url,
      headers: { Authorization: token },
      timeoutMs,
      maxRetries,
      retryDelayMs,
    });
  }

  async connect() {
    if (!this.client.initialized) await this.client.initialize();
    return this;
  }

  async listTools() {
    return this.client.listTools();
  }

  /**
   * 调用一个 iFinD MCP 工具，返回解开两层 JSON 后的 {code,msg,data}。
   * 例：result.content[0].text = {"code":1,"msg":"success","data":"[...]"}; data 再 parse 一次。
   */
  async callTool(name, args = {}) {
    const r = await this.client.callTool(name, args);
    if (r.isError) throw new IfindMcpError(`iFinD ${name} 返回 isError: ${r.text.slice(0, 300)}`);
    const envelope = parseMaybeJson(r.text);
    if (!envelope || typeof envelope !== 'object' || envelope.code === undefined) {
      return { code: 1, msg: 'ok', data: envelope, rawText: r.text };
    }
    if (envelope.code !== 1) {
      throw new IfindMcpError(`iFinD ${name} code=${envelope.code}: ${envelope.msg ?? ''}`, {
        code: envelope.code, subCode: envelope.subCode, subMsg: envelope.subMsg,
      });
    }
    return {
      code: envelope.code,
      msg: envelope.msg,
      data: parseMaybeJson(envelope.data),
      rawText: r.text,
    };
  }

  // ---- 作业所需的常用能力 ----
  async searchNotice({ query, start, end, size = 8 }) {
    return this.callTool('search_notice', { query, size, time_start: start, time_end: end });
  }

  async searchNews({ query, start, end, size = 8, dataSource }) {
    const args = { query, size, time_start: start, time_end: end };
    if (dataSource) args.data_source = dataSource;
    return this.callTool('search_news', args);
  }

  async searchTrendingNews({ size = 10, ...rest } = {}) {
    return this.callTool('search_trending_news', { size, ...rest });
  }

  async stockSummary(query) {
    return this.callTool('get_stock_summary', { query });
  }

  async securityIndicators(query, market = 'A股') {
    return this.callTool('get_security_indicators', { query, market });
  }

  async highfreqQuotes({ dataMode = 'real_time', symbols, interval, indicators, market = 'A股' }) {
    const args = { data_mode: dataMode, symbols, market };
    if (interval !== undefined) args.interval = interval;
    if (indicators !== undefined) args.indicators = indicators;
    return this.callTool('security_highfreq_quotes', args);
  }

  async searchSecurities(query, market = 'A股') {
    return this.callTool('search_securities', { query, market });
  }

  async marketStatistics(market, query) {
    return this.callTool('market_statistics', { market, query });
  }

  async searchSpecialText({ size = 10, startDate, security, endDate, source, query }) {
    return this.callTool('search_special_text', {
      size, start_date: startDate, security, end_date: endDate, source, query,
    });
  }
}
