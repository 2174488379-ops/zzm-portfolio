// 凭证加载：只从环境变量或本机 secrets 文件读取，绝不写回、绝不打印明文。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();

export const DEFAULT_SECRETS = {
  fuyaoApiKey: {
    env: 'FUYAO_API_KEY',
    file: path.join(HOME, '.dsh', 'secrets', 'fuyao_api_key.txt'),
    label: '扶摇 API Key',
  },
  ifindMcpToken: {
    env: 'IFIND_MCP_TOKEN',
    file: path.join(HOME, '.dsh', 'secrets', 'ifind_mcp_token.txt'),
    label: 'iFinD MCP Token',
  },
};

function clean(raw) {
  return String(raw ?? '').replace(/^\uFEFF/, '').trim().replace(/^["']|["']$/g, '').trim();
}

/** @returns {{value: string, source: 'env'|'file', label: string} | null} */
export function loadCredential(spec) {
  const envVal = clean(process.env[spec.env]);
  if (envVal) return { value: envVal, source: 'env', label: spec.label };
  try {
    if (fs.existsSync(spec.file)) {
      const fileVal = clean(fs.readFileSync(spec.file, 'utf8'));
      if (fileVal) return { value: fileVal, source: 'file', label: spec.label };
    }
  } catch {
    // 读取失败时返回 null，由调用方给出可解释的缺失提示。
  }
  return null;
}

export function loadRuntimeCredentials() {
  return {
    fuyao: loadCredential(DEFAULT_SECRETS.fuyaoApiKey),
    ifind: loadCredential(DEFAULT_SECRETS.ifindMcpToken),
  };
}

export function requireCredential(cred, envName) {
  if (!cred) {
    throw new Error(`缺少凭证 ${envName}：请设置环境变量，或把 token 放到默认 secrets 文件（chmod 600）。`);
  }
  return cred.value;
}

/** 只返回可安全展示的指纹，例如长度与来源；不返回 key 本身。 */
export function credentialMeta(cred) {
  if (!cred) return { present: false };
  return { present: true, source: cred.source, length: cred.value.length };
}
