// 从数据种子读取 12 只观察股，并转换为同花顺 thscode。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = path.resolve(HERE, '..');
export const WORK_ROOT = path.resolve(PACKAGE_ROOT, '..');
// 兼容两种布局：① 打包在最终交付内（01_风险雷达/data-access → ../data/market_seed.json）；
// ② 开发目录独立运行（01_风险雷达_数据接入 → ../01_风险雷达_数据种子/market_seed.json）。
const SEED_CANDIDATES = [
  path.join(WORK_ROOT, 'data', 'market_seed.json'),
  path.join(WORK_ROOT, '01_风险雷达_数据种子', 'market_seed.json'),
];
export const DEFAULT_SEED_PATH = SEED_CANDIDATES.find((p) => fs.existsSync(p)) ?? SEED_CANDIDATES[0];

/** 六位 A 股代码 → 同花顺 thscode（沪市 6/9 → .SH；深市 0/3 → .SZ；北交所 4/8 → .BJ） */
export function toThscode(code) {
  const c = String(code ?? '').trim();
  if (c.includes('.')) return c.toUpperCase();
  if (!/^\d{6}$/.test(c)) throw new Error(`非法 A 股代码: ${code}`);
  if (/^[69]/.test(c)) return `${c}.SH`;
  if (/^[03]/.test(c)) return `${c}.SZ`;
  if (/^[48]/.test(c)) return `${c}.BJ`;
  throw new Error(`无法判断交易所: ${code}`);
}

export function loadSeed(seedPath = process.env.RISK_RADAR_SEED || DEFAULT_SEED_PATH) {
  if (!fs.existsSync(seedPath)) throw new Error(`找不到数据种子: ${seedPath}（可用 RISK_RADAR_SEED 指定）`);
  const raw = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  return raw;
}

export function getWatchlist(seed) {
  const stocks = seed?.stocks ?? {};
  return Object.values(stocks).map((s) => ({
    code: s.code,
    name: s.name,
    thscode: toThscode(s.code),
    snapshot: s.snapshot ?? null,
  }));
}

export function seedMeta(seed) {
  return {
    as_of: seed?.meta?.as_of ?? null,
    generated_at: seed?.meta?.generated_at ?? null,
    market_status: seed?.meta?.market_status ?? null,
  };
}
