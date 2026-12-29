import type { GiteeConfig } from '../types';

export class GiteeHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GiteeHttpError';
    this.status = status;
  }
}

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeUtf8Base64(b64: string): string {
  const cleaned = b64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function buildContentsUrl(cfg: GiteeConfig, path: string, query?: Record<string, string>): string {
  const encodedPath = path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const base = `https://gitee.com/api/v5/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;
  if (!query) return base;
  const params = new URLSearchParams(query);
  return `${base}?${params.toString()}`;
}

export async function fetchGiteeJson<T>(
  cfg: GiteeConfig,
  path: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ data: T | null; sha: string | null }> {
  const url = buildContentsUrl(cfg, path, {
    ref: cfg.branch,
    _t: String(Date.now()),
  });

  // Strictly only Authorization header (Gitee CORS blocks custom Cache-Control headers).
  const resp = await fetchImpl(url, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
    },
  });

  if (resp.status === 404) {
    return { data: null, sha: null };
  }
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 240);
    throw new GiteeHttpError(resp.status, `Gitee GET ${path} 失败 (HTTP ${resp.status}): ${body}`);
  }

  const wrapper = (await resp.json()) as { sha?: string; content?: string } | unknown[];
  if (Array.isArray(wrapper) || !wrapper || typeof wrapper.content !== 'string') {
    return { data: null, sha: null };
  }

  const decoded = decodeUtf8Base64(wrapper.content);
  const data = JSON.parse(decoded) as T;
  return { data, sha: wrapper.sha ?? null };
}

export async function writeGiteeJson<T>(
  cfg: GiteeConfig,
  path: string,
  data: T,
  message: string,
  sha: string | null,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string> {
  const url = buildContentsUrl(cfg, path);
  const method = sha ? 'PUT' : 'POST';
  const payload: Record<string, string> = {
    content: encodeUtf8Base64(JSON.stringify(data, null, 2)),
    message,
    branch: cfg.branch,
  };
  if (sha) {
    payload.sha = sha;
  }

  const resp = await fetchImpl(url, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json;charset=UTF-8',
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).slice(0, 240);
    throw new GiteeHttpError(resp.status, `Gitee ${method} ${path} 失败 (HTTP ${resp.status}): ${body}`);
  }

  const res = (await resp.json().catch(() => ({}))) as { content?: { sha?: string } };
  return res.content?.sha ?? '';
}

export async function testGiteeConnection(
  cfg: GiteeConfig,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; error?: string }> {
  const url = `https://gitee.com/api/v5/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/branches/${encodeURIComponent(cfg.branch)}?_t=${Date.now()}`;
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
      },
    });
    if (resp.ok) {
      return { ok: true };
    }
    if (resp.status === 401 || resp.status === 403) {
      return { ok: false, error: `令牌无效或权限不足 (HTTP ${resp.status})，请确认已勾选 projects 权限。` };
    }
    if (resp.status === 404) {
      return {
        ok: false,
        error: `未找到仓库或分支 ${cfg.branch} (HTTP 404)，请确认仓库路径正确且电脑端已初始化分支。`,
      };
    }
    return { ok: false, error: `Gitee 连接失败 (HTTP ${resp.status})` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '无法连接到 Gitee 仓库',
    };
  }
}
