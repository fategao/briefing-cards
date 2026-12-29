import { useState, type FormEvent } from 'react';
import { testGiteeConnection } from '../lib/gitee';
import { parseSetupHash } from '../lib/sync';
import type { GiteeConfig } from '../types';

interface SetupViewProps {
  initialConfig: Partial<GiteeConfig> | null;
  onSave: (cfg: GiteeConfig) => void;
  onCancel?: () => void;
}

export function SetupView({ initialConfig, onSave, onCancel }: SetupViewProps) {
  const [owner, setOwner] = useState(initialConfig?.owner ?? 'ghostwfdaefd');
  const [repo, setRepo] = useState(initialConfig?.repo ?? 'wiki');
  const [branch, setBranch] = useState(initialConfig?.branch ?? 'cards-data');
  const [token, setToken] = useState(initialConfig?.token ?? '');
  const [quickImport, setQuickImport] = useState('');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');

  const applyQuickImport = (raw: string) => {
    setQuickImport(raw);
    const trimmed = raw.trim();
    const hashIdx = trimmed.indexOf('#setup=');
    const candidate = hashIdx >= 0 ? trimmed.slice(hashIdx) : trimmed.startsWith('setup=') ? `#${trimmed}` : '';
    if (!candidate) return;
    const parsed = parseSetupHash(candidate);
    if (parsed) {
      if (parsed.owner) setOwner(parsed.owner);
      if (parsed.repo) setRepo(parsed.repo);
      if (parsed.branch) setBranch(parsed.branch);
      if (parsed.token) setToken(parsed.token);
      setError('');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const cfg: GiteeConfig = {
      owner: owner.trim(),
      repo: repo.trim(),
      branch: branch.trim() || 'cards-data',
      token: token.trim(),
    };
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      setError('请完整填写仓库路径和 Gitee 私人访问令牌。');
      return;
    }

    setTesting(true);
    const res = await testGiteeConnection(cfg);
    setTesting(false);
    if (!res.ok) {
      setError(res.error ?? '连接失败，请检查令牌权限（需勾选 projects）与分支名。');
      return;
    }
    onSave(cfg);
  };

  return (
    <main className="setup-shell">
      <section className="setup-card">
        <div className="setup-badge">首次连接</div>
        <h1 className="setup-title">连接你的私有 Gitee 数据源</h1>
        <p className="setup-desc">
          公网页面不含任何隐私数据。令牌仅保存在本机浏览器本地，用于直接读写你的私有仓库分支。
        </p>

        <form className="setup-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>一键粘贴配置链接（可选）</span>
            <input
              type="text"
              placeholder="粘贴电脑生成的 #setup=... 链接自动填入"
              value={quickImport}
              onChange={(e) => applyQuickImport(e.target.value)}
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span>Gitee 用户名</span>
              <input value={owner} onChange={(e) => setOwner(e.target.value)} required />
            </label>
            <label className="field">
              <span>私有仓库名</span>
              <input value={repo} onChange={(e) => setRepo(e.target.value)} required />
            </label>
          </div>

          <label className="field">
            <span>隔离数据分支</span>
            <input value={branch} onChange={(e) => setBranch(e.target.value)} required />
          </label>

          <label className="field">
            <span>Gitee 私人访问令牌（仅需 projects 权限）</span>
            <input
              type="password"
              autoComplete="off"
              placeholder="在 Gitee 设置 → 安全设置 → 私人令牌 生成"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </label>

          {error && <div className="setup-error">{error}</div>}

          <div className="setup-actions">
            <button type="submit" className="btn-primary" disabled={testing}>
              {testing ? '正在校验连通性…' : '测试连接并进入卡片'}
            </button>
            {onCancel && (
              <button type="button" className="btn-ghost" onClick={onCancel}>
                返回
              </button>
            )}
          </div>
        </form>
      </section>
    </main>
  );
}
