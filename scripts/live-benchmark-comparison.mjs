function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] : undefined;
}

function metricChange(current, baseline, limitPercent) {
  if (!Number.isFinite(current) || !Number.isFinite(baseline) || baseline <= 0) {
    return { current: current ?? null, baseline: baseline ?? null, increasePercent: null, status: 'BLOCKED' };
  }
  const increasePercent = Number(((current / baseline - 1) * 100).toFixed(2));
  const withinLimit = current * 100 <= baseline * (100 + limitPercent);
  return { current, baseline, increasePercent, limitPercent, status: withinLimit ? 'PASS' : 'FAIL' };
}

const sha256 = /^[a-f0-9]{64}$/;
const memoryFields = ['extensionHostRssBytes', 'extensionHostHeapUsedBytes', 'rendererHeapUsedBytes', 'rendererHeapTotalBytes'];
const isMeasurement = (value) => Number.isFinite(value) && value >= 0;
const hasText = (value) => typeof value === 'string' && value.length > 0;

function hasMeasurements(samples, count, isValid = isMeasurement) {
  return Array.isArray(samples) && samples.length === count && samples.every(isValid);
}

function hasRequiredSamples(runs, report, reference) {
  return runs.length === 10 && runs.every((run) =>
    run.version === reference.version && run.expectedGitLabVersion === reference.version &&
    run.selectedGroup === reference.selectedGroup && run.cdpBrowser === reference.cdpBrowser &&
    run.vscodeVersion === report.vscodeVersion && run.testedArtifact?.sha256 === report.testedArtifact.sha256 &&
    run.fixture?.kind === 'load' && run.fixture.runId === report.runId &&
    run.fixture.expectedRepoCount === 20 && run.fixture.renderedGraphNodes === 200 &&
    isMeasurement(run.coldInteractiveReadyMs) &&
    Number.isSafeInteger(run.localSearchApiRequests) && run.localSearchApiRequests >= 0 &&
    hasMeasurements(run.warmNavigationMs?.samples, 30) && hasMeasurements(run.localRepoSearchMs?.samples, 30) &&
    hasMeasurements(run.memory?.samples, 32, (sample) => sample &&
      memoryFields.every((field) => Number.isSafeInteger(sample[field]) && sample[field] > 0) &&
      sample.rendererHeapUsedBytes <= sample.rendererHeapTotalBytes));
}

function followsPairOrder(runs, firstPosition) {
  return runs.every((run, index) =>
    run.round === index + 1 && run.pairPosition === (index % 2 === 0 ? firstPosition : 3 - firstPosition) &&
    run.webview?.targetId && run.memory.samples.every((sample, point) => {
      if (point === 0) return sample.stage === 'interactive';
      if (point === 31) return sample.stage === 'graph-rendered';
      return sample.stage === 'warm-navigation' && sample.operation === point;
    }));
}

function collect(environmentResults) {
  const warm = environmentResults.flatMap((result) => result.warmNavigationMs?.samples ?? []);
  const search = environmentResults.flatMap((result) => result.localRepoSearchMs?.samples ?? []);
  const cold = environmentResults.map((result) => result.coldInteractiveReadyMs).filter(Number.isFinite);
  const memory = environmentResults.flatMap((result) => result.memory?.samples ?? []);
  return {
    coldP95: percentile(cold, 0.95),
    warmP95: percentile(warm, 0.95),
    searchP95: percentile(search, 0.95),
    hostPeakRss: memory.length ? Math.max(...memory.map((sample) => sample.extensionHostRssBytes)) : undefined,
    hostPeakHeap: memory.length ? Math.max(...memory.map((sample) => sample.extensionHostHeapUsedBytes)) : undefined,
    rendererPeakHeap: memory.length ? Math.max(...memory.map((sample) => sample.rendererHeapUsedBytes)) : undefined
  };
}

export function compareLiveBenchmarks(current, baseline, limitPercent = 10) {
  const identityMatches = current?.schema === 'GitLabWorkspaceLiveVerification/v1' &&
    baseline?.schema === 'GitLabWorkspaceLiveVerification/v1' && current.mode === 'benchmark' && baseline.mode === 'benchmark' &&
    current.fixture === baseline.fixture && current.fixture === 'load' && hasText(current.runId) && current.runId === baseline.runId &&
    hasText(current.vscodeVersion) && current.vscodeVersion === baseline.vscodeVersion &&
    sha256.test(current.testedArtifact?.sha256) && sha256.test(baseline.testedArtifact?.sha256) &&
    current.testedArtifact.sha256 !== baseline.testedArtifact.sha256 &&
    [current, baseline].every((report) => Array.isArray(report.environments) && report.environments.length > 0 &&
      report.environments.every((run) => hasText(run?.environment)) &&
      (report.failures === undefined || Array.isArray(report.failures))) &&
    current.paired === baseline.paired;
  if (!identityMatches) return { status: 'BLOCKED', reason: 'Baseline and revision must use distinct VSIX files, the same load run, benchmark tool, and VS Code version.' };

  const currentNames = [...new Set((current.environments ?? []).map((result) => result.environment))];
  const environments = currentNames.map((environment) => {
    const currentRuns = (current.environments ?? []).filter((item) => item.environment === environment);
    const baselineRuns = (baseline.environments ?? []).filter((item) => item.environment === environment);
    const result = currentRuns[0];
    const old = baselineRuns[0];
    const runFailed = [baseline, current].some((report) =>
      report.failures?.some((failure) => failure?.environment === environment));
    if (!old || runFailed || !hasText(result.version) || !hasText(result.selectedGroup) || !hasText(result.cdpBrowser) ||
      currentRuns.some((run) => run.status !== 'PASS') ||
      baselineRuns.some((run) => run.status !== 'PASS' && run.status !== 'FAIL')) {
      return { environment, status: 'BLOCKED', reason: 'Both artifacts must complete the same GitLab fixture without a test failure.' };
    }
    if (!hasRequiredSamples(currentRuns, current, result) || !hasRequiredSamples(baselineRuns, baseline, result)) {
      return { environment, status: 'BLOCKED', reason: 'Each artifact requires 10 matching sessions with 30 warm, 30 search and 32 valid heap samples each.' };
    }
    if (current.paired && (!followsPairOrder(currentRuns, 2) || !followsPairOrder(baselineRuns, 1))) {
      return { environment, status: 'BLOCKED', reason: 'Paired reports require alternating artifact order and ordered heap samples from the Webview.' };
    }
    const currentMetrics = collect(currentRuns);
    const baselineMetrics = collect(baselineRuns);
    const metrics = {
      coldInteractiveP95: metricChange(currentMetrics.coldP95, baselineMetrics.coldP95, limitPercent),
      warmNavigationP95: metricChange(currentMetrics.warmP95, baselineMetrics.warmP95, limitPercent),
      localSearchP95: metricChange(currentMetrics.searchP95, baselineMetrics.searchP95, limitPercent),
      extensionHostPeakRss: metricChange(currentMetrics.hostPeakRss, baselineMetrics.hostPeakRss, limitPercent),
      extensionHostPeakHeap: metricChange(currentMetrics.hostPeakHeap, baselineMetrics.hostPeakHeap, limitPercent),
      rendererPeakHeap: metricChange(currentMetrics.rendererPeakHeap, baselineMetrics.rendererPeakHeap, limitPercent)
    };
    const statuses = Object.values(metrics).map((metric) => metric.status);
    return { environment, status: statuses.includes('FAIL') ? 'FAIL' : statuses.includes('BLOCKED') ? 'BLOCKED' : 'PASS', metrics };
  });
  const expectedEnvironments = new Set((baseline.environments ?? []).map((result) => result.environment));
  if (environments.length !== expectedEnvironments.size || environments.some((result) => !expectedEnvironments.has(result.environment))) {
    return { status: 'BLOCKED', reason: 'Baseline and revision environments do not match.', environments };
  }
  return { status: environments.some((result) => result.status === 'FAIL') ? 'FAIL' : environments.some((result) => result.status === 'BLOCKED') ? 'BLOCKED' : 'PASS', limitPercent, environments };
}
