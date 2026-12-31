#!/usr/bin/env node
/**
 * Public-repo privacy & secret leak guard for briefing-cards.
 * Scans src/, public/, index.html, and dist/ (when built) for:
 *   1. Forbidden runtime/data files
 *   2. Secret/token patterns (Gitee hex PAT, GitHub PAT, private keys, API keys)
 *   3. Chinese PII patterns (18-digit ID card, 11-digit mainland mobile)
 *   4. Hardcoded internal/notice URLs that must only live in private feed data
 *   5. Optional local-only blocklist from .privacy-local.json (git-ignored)
 *
 * Usage:
 *   node scripts/check-privacy.mjs
 *   node scripts/check-privacy.mjs --self-test
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXT_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.webmanifest',
  '.svg',
]);

const FORBIDDEN_FILENAMES = new Set([
  'cards_config.json',
  'cards_sync_state.json',
  '.env',
  'feed.json',
  'phone-checks.json',
  'notes.json',
  'push-config.json',
]);

const RULES = [
  { name: 'bearer_hex_token', pattern: /Bearer\s+[0-9a-f]{32}\b/gi },
  { name: 'json_hex_token', pattern: /"token"\s*:\s*"[0-9a-f]{24,}"/gi },
  { name: 'github_pat', pattern: /\bghp_[A-Za-z0-9]{20,}\b/g },
  { name: 'github_fine_pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'api_sk_key', pattern: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { name: 'private_key_block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: 'cn_id_card',
    pattern: /(?<![0-9])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9])/g,
  },
  { name: 'cn_mobile', pattern: /(?<![0-9])1[3-9]\d{9}(?![0-9])/g },
  { name: 'notice_kdocs_url', pattern: /kdocs\.cn\//gi },
  { name: 'notice_qqdocs_url', pattern: /docs\.qq\.com\//gi },
  { name: 'notice_meeting_url', pattern: /meeting\.tencent\.com\//gi },
  { name: 'notice_weixin_url', pattern: /mp\.weixin\.qq\.com\//gi },
  { name: 'notice_internal_ip', pattern: /219\.230\.201\.88/g },
];

function loadLocalKeywords() {
  const localPath = path.join(ROOT, '.privacy-local.json');
  if (!fs.existsSync(localPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
  if (!Array.isArray(parsed.keywords)) return [];
  return parsed.keywords.map((k) => String(k).trim()).filter(Boolean);
}

function scanText(text, label, localKeywords) {
  const hits = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      hits.push(`${label}: matched rule [${rule.name}]`);
    }
  }
  for (const kw of localKeywords) {
    if (text.includes(kw)) {
      hits.push(`${label}: matched local keyword rule`);
    }
  }
  return hits;
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function runSelfTest() {
  const assert = (cond, msg) => {
    if (!cond) throw new Error(`Self-test failed: ${msg}`);
  };
  assert(scanText('export const title = "近期待办";', 'clean.ts', []).length === 0, 'clean text flagged');
  assert(
    scanText('const x = "ghp_1234567890abcdefghij";', 'secret.ts', []).length > 0,
    'github_pat missed',
  );
  assert(
    scanText('Authorization: Bearer 0123456789abcdef0123456789abcdef', 'tok.ts', []).length > 0,
    'bearer_hex_token missed',
  );
  assert(scanText('id=11010119990101123X', 'id.ts', []).length > 0, 'cn_id_card missed');
  assert(scanText('tel=13800138000', 'tel.ts', []).length > 0, 'cn_mobile missed');
  assert(
    scanText('https://kdocs.cn/l/abc123', 'url.ts', []).length > 0,
    'notice_kdocs_url missed',
  );
  assert(
    scanText('contains synthetic-blocked-item', 'kw.ts', ['synthetic-blocked-item']).length > 0,
    'local keyword missed',
  );
  console.log('PRIVACY_SELF_TEST_OK (7/7 assertions passed)');
}

function main() {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    return;
  }

  const localKeywords = loadLocalKeywords();
  const targets = [
    ...walkFiles(path.join(ROOT, 'src')),
    ...walkFiles(path.join(ROOT, 'public')),
    ...walkFiles(path.join(ROOT, 'worker')),
    ...walkFiles(path.join(ROOT, 'dist')),
  ];
  const indexHtml = path.join(ROOT, 'index.html');
  if (fs.existsSync(indexHtml)) targets.push(indexHtml);

  const violations = [];
  let scannedCount = 0;

  for (const file of targets) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const base = path.basename(file);
    if (FORBIDDEN_FILENAMES.has(base)) {
      violations.push(`${rel}: forbidden runtime/data file present in publishable tree`);
      continue;
    }
    if (!TEXT_EXTS.has(path.extname(file).toLowerCase())) {
      continue;
    }
    const content = fs.readFileSync(file, 'utf-8');
    scannedCount += 1;
    violations.push(...scanText(content, rel, localKeywords));
  }

  if (violations.length > 0) {
    console.error(`PRIVACY_CHECK_FAILED (${violations.length} hit(s)):`);
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }

  console.log(
    `PRIVACY_CHECK_OK (scanned ${scannedCount} files, local_keywords=${localKeywords.length})`,
  );
}

main();
