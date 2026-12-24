/** @jsxImportSource preact */
import { advancedReviewFeatures, type RolloutPeer } from '../workspace/reviewLaunchProtocol';
import { reviewerDefinitions, type ReviewerCapabilities, type ReviewerToolId, type ReviewSessionSummary } from '../workspace/reviewSessionProtocol';

export function reviewFormOptions(tool: ReviewerToolId, repo: string | undefined, inputs: Record<string, string>,
  sessions: ReviewSessionSummary[], repositories: readonly { path: string; name: string }[], launchV2: boolean, capabilities?: ReviewerCapabilities) {
  const prefix = reviewerDefinitions[tool].card + '.';
  const enabled = advancedReviewFeatures(launchV2, capabilities);
  const history = sessions.filter(s => s.tool === tool && s.state === 'published' && s.comparisonAvailable && s.repositoryPath === repo);
  const previous = inputs[prefix + 'previous'] ?? '';
  const peers = repositories.filter(r => r.path !== repo);
  const monitor = inputs[prefix + 'noFsmonitor'] === 'true';
  const raw = inputs[prefix + 'rollout'];
  let rows: RolloutPeer[] = [];
  try {
    const saved = JSON.parse(raw || '[]');
    if (Array.isArray(saved) && saved.every(r => typeof r?.path === 'string' && r.rollout)) rows = saved;
  } catch { /* A stale draft can be cleared below. */ }
  const invalid = !!previous && (!enabled.compare || !history.some(s => s.requestId === previous)) ||
    monitor && !enabled.fsmonitor || !!raw && (!enabled.rollout || !rows.length || rows.some(r => !peers.some(p => p.path === r.path)));
  return { enabled, history, previous, peers, monitor, rows, invalid, prefix };
}

const labels = { entry: '主 Repo 先', peer: '關聯 Repo 先', either: '皆可', none: '不回復' };
export function ReviewOptions({ form, update }: {
  form: ReturnType<typeof reviewFormOptions>; update: (values: Record<string, string>) => void;
}) {
  const { enabled, history, previous, peers, monitor, rows, invalid, prefix } = form;
  if (!invalid && !enabled.compare && !enabled.rollout && !enabled.fsmonitor) return null;
  const save = (items: RolloutPeer[]) => update({ [prefix + 'rollout']: items.length ? JSON.stringify(items) : '' });
  const change = (index: number, patch: Partial<RolloutPeer['rollout']>) =>
    save(rows.map((r, i) => i === index ? { ...r, rollout: { ...r.rollout, ...patch } } : r));
  return <details class="review-options">
    <summary>進階審查選項{previous || monitor || rows.length ? '（已設定）' : ''}</summary>
    {invalid && <p role="alert">已保存的進階選項目前無法使用，請確認安裝版本與 Repo。
      <button type="button" onClick={() => update({ [prefix + 'previous']: '',
        ...(prefix === 'release-review.' ? { 'release-review.rollout': '', 'release-review.noFsmonitor': '' } : {}) })}>清除進階選項</button></p>}
    {enabled.compare && <label>歷次比較<select value={previous} onChange={e => update({ [prefix + 'previous']: e.currentTarget.value })}>
      <option value="">{history.length ? '不比對' : '此 Repo 暫無已驗證的發布紀錄'}</option>
      {history.map(s => <option key={s.requestId} value={s.requestId}>{s.updatedAt} · {s.base ? s.head + ' → ' + s.base : s.security?.commit ?? s.headSha?.slice(0, 8) ?? 'HEAD'} · {s.requestId.slice(0, 8)}</option>)}
    </select></label>}
    {enabled.rollout && <fieldset><legend>跨 Repo 部署與回復</legend>
      {rows.map(({ path, rollout }, index) => <fieldset key={path}>
        <legend>{path}</legend>
        {(['current', 'planned'] as const).map(key => <label>{key === 'current' ? '目前版本' : '計畫版本'}
          <input value={rollout[key] ?? 'HEAD'} onInput={e => change(index, { [key]: e.currentTarget.value })} /></label>)}
        {(['deploy_first', 'rollback_first'] as const).map(key => <label>{key === 'deploy_first' ? '部署順序' : '回復順序'}
          <select value={rollout[key] ?? 'either'} onChange={e => change(index, { [key]: e.currentTarget.value })}>
            {Object.entries(labels).filter(([v]) => key === 'rollback_first' || v !== 'none').map(([v, label]) => <option value={v}>{label}</option>)}
          </select></label>)}
        <button type="button" onClick={() => save(rows.filter(r => r.path !== path))}>移除關聯 Repo</button>
      </fieldset>)}
      <label>新增關聯 Repo<select value="" onChange={e => {
        const path = e.currentTarget.value;
        if (path) save([...rows, { path, rollout: { current: 'HEAD', planned: 'HEAD', deploy_first: 'either', rollback_first: 'either' } }]);
      }}><option value="">{peers.length ? '選擇其他 Repo' : '工作區沒有其他 Repo'}</option>
        {peers.filter(p => !rows.some(r => r.path === p.path)).map(p => <option value={p.path}>{p.name} — {p.path}</option>)}
      </select></label>
    </fieldset>}
    {enabled.fsmonitor && <label><input type="checkbox" checked={monitor} onChange={e => update({ [prefix + 'noFsmonitor']: String(e.currentTarget.checked) })} />
      本次停用 Git 檔案監控（fsmonitor）</label>}
  </details>;
}
