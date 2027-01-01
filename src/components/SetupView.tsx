import { useState, type FormEvent } from 'react';
import { testGiteeConnection } from '../lib/gitee';
import { openNativeNotificationSettings } from '../lib/nativeAlarms';
import { parseSetupHash } from '../lib/sync';
import type { GiteeConfig, PersonRole } from '../types';
import { SetupBrandMark } from './Icons';

interface SetupViewProps {
  initialConfig: Partial<GiteeConfig> | null;
  pushAvailable?: boolean;
  pushSubscribed?: boolean;
  pushBusy?: boolean;
  isNativeApp?: boolean;
  nativeAlarmCount?: number;
  onEnablePush?: () => Promise<{ ok: boolean; message: string }>;
  onTestPush?: () => Promise<{ ok: boolean; message: string }>;
  onSave: (cfg: GiteeConfig) => void;
  onCancel?: () => void;
}

export function SetupView({
  initialConfig,
  pushAvailable = false,
  pushSubscribed = false,
  pushBusy = false,
  isNativeApp = false,
  nativeAlarmCount = 0,
  onEnablePush,
  onTestPush,
  onSave,
  onCancel,
}: SetupViewProps) {
  const [owner, setOwner] = useState(initialConfig?.owner ?? 'ghostwfdaefd');
  const [repo, setRepo] = useState(initialConfig?.repo ?? 'wiki');
  const [branch, setBranch] = useState(initialConfig?.branch ?? 'cards-data');
  const [token, setToken] = useState(initialConfig?.token ?? '');
  const [role, setRole] = useState<PersonRole>(initialConfig?.role ?? 'me');
  const [quickImport, setQuickImport] = useState('');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [pushFeedback, setPushFeedback] = useState<{ ok: boolean; text: string } | null>(null);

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
      if (parsed.role) setRole(parsed.role);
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
      role,
    };
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      setError('请完整填写仓库路径与访问令牌。');
      return;
    }

    setTesting(true);
    const res = await testGiteeConnection(cfg);
    setTesting(false);
    if (!res.ok) {
      setError(res.error ?? '连接失败，请检查令牌权限与分支名。');
      return;
    }
    onSave(cfg);
  };

  const handlePushAction = async () => {
    setPushFeedback(null);
    const fn = pushSubscribed ? onTestPush : onEnablePush;
    if (!fn) return;
    const res = await fn();
    if (res.message) {
      setPushFeedback({ ok: res.ok, text: res.message });
    }
  };

  return (
    <main className="setup-shell">
      <section className="setup-card">
        <header className="setup-head">
          <SetupBrandMark />
          <div className="setup-title-wrap">
            <h1 className="setup-title">连接私有数据源</h1>
            <p className="setup-subtitle">近期待办 · 仅保存在本机浏览器</p>
          </div>
        </header>

        <form className="setup-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>配置链接快速导入</span>
            <input
              type="text"
              placeholder="#setup=..."
              value={quickImport}
              onChange={(e) => applyQuickImport(e.target.value)}
            />
          </label>

          <div className="setup-divider" aria-hidden="true" />

          <label className="field">
            <span>Gitee 用户名</span>
            <input
              autoComplete="username"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              required
            />
          </label>

          <label className="field">
            <span>私有仓库</span>
            <input value={repo} onChange={(e) => setRepo(e.target.value)} required />
          </label>

          <label className="field">
            <span>数据分支</span>
            <input value={branch} onChange={(e) => setBranch(e.target.value)} required />
          </label>

          <label className="field">
            <span>Gitee 私人令牌（仅需 projects 权限）</span>
            <input
              type="password"
              autoComplete="off"
              placeholder="填入私人访问令牌"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </label>

          <div className="field">
            <span>本机身份（用于区分随记与推送对象）</span>
            <div className="role-toggle-row" role="group" aria-label="选择本机身份">
              <button
                type="button"
                aria-pressed={role === 'me'}
                className={`rem-chip ${role === 'me' ? 'is-selected' : ''}`}
                onClick={() => setRole('me')}
              >
                主账号（小高）
              </button>
              <button
                type="button"
                aria-pressed={role === 'partner'}
                className={`rem-chip ${role === 'partner' ? 'is-selected' : ''}`}
                onClick={() => setRole('partner')}
              >
                共享账号（小姜）
              </button>
            </div>
          </div>

          {error && <div className="setup-error">{error}</div>}

          {onCancel && pushAvailable && (
            <div className="setup-push-box">
              <div className="setup-push-row">
                <div className="push-bar-info">
                  <span className={`push-dot ${pushSubscribed ? 'is-on' : ''}`} aria-hidden="true" />
                  <span className="push-bar-text">
                    {isNativeApp
                      ? pushSubscribed
                        ? `本地系统闹钟已开启（已挂起 ${nativeAlarmCount} 个）`
                        : '本地系统闹钟未开启'
                      : pushSubscribed
                        ? 'Edge 后台推送已开启'
                        : 'Edge 后台推送未开启'}
                  </span>
                </div>
                <button
                  type="button"
                  className={`push-bar-btn ${pushSubscribed ? 'is-secondary' : ''}`}
                  onClick={() => void handlePushAction()}
                  disabled={pushBusy || role !== (initialConfig?.role ?? 'me')}
                  title={role !== (initialConfig?.role ?? 'me') ? '请先保存新的本机身份' : undefined}
                >
                  {pushBusy
                    ? '处理中…'
                    : role !== (initialConfig?.role ?? 'me')
                      ? '请先保存'
                      : pushSubscribed
                        ? isNativeApp
                          ? '测试闹钟'
                          : '测试推送'
                        : '一键开启'}
                </button>
              </div>
              {pushFeedback && (
                <div className={pushFeedback.ok ? 'setup-push-ok' : 'push-bar-error'}>
                  {pushFeedback.text}
                </div>
              )}
              {isNativeApp && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ width: '100%', marginTop: '8px' }}
                  onClick={() => {
                    void openNativeNotificationSettings().then((res) => {
                      if (!res.ok && res.error) {
                        setPushFeedback({ ok: false, text: res.error });
                      }
                    });
                  }}
                >
                  打开通知设置（锁屏 / 铃声 / 震动）
                </button>
              )}
            </div>
          )}

          <div className="setup-actions">
            <button type="submit" className="btn-primary" disabled={testing}>
              {testing ? '正在校验连接…' : '测试连接并进入'}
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
