import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { BmadReadCache, parseBmadCatalog, readBmadWorkflow } from '../../src/workspace/bmadWorkflow';
import type { BmadWorkflowSnapshot } from '../../src/workspace/bmadProtocol';

const CATALOG = readFileSync(path.join(process.cwd(), 'resources/bmad/bmad-help.csv'), 'utf8');
const LEGACY_MANIFEST = '_bmad/_config/manifest.yaml';
const CORE_RECORD = '.agents/skills/bmod-core-tools/bmod.toml';
const METHOD_RECORD = '.agents/skills/bmod-method/bmod.toml';
const RENDERER = '_bmad/scripts/render_skill.py';
const OUTPUT = '_bmad-output';
const INITIATIVE = 'initiative-checkout';
const EPIC = 'epic-pricing';
const EPIC_TICKETS = `${OUTPUT}/${INITIATIVE}/tickets/${EPIC}/tickets`;
const fixtureConfig = (output = OUTPUT, active = '') => `[core]\noutput_folder = ${JSON.stringify(output)}\nactive_initiative = ${JSON.stringify(active)}\n`;
const record = (code: string, version = '7.2.0') => {
  const module = code === 'method' ? 'BMad Method' : 'BMad Core Tools';
  const skills = parseBmadCatalog(CATALOG).filter(node => node.module === module).map(node => node.skill);
  return `[bmod]\ncode = "${code}"\nversion = "${version}"\nskills = ${JSON.stringify(skills)}\n`;
};
const front = (fields: string) => `---\n${fields}\n---\nFixture document\n`;
const plan = (status: string, ticket = "''", extra = '') => front(`title: Working plan\ntype: feature\nticket: ${ticket}\nstatus: ${status}\n${extra}`);
const entry = (id: number, title: string, after: number[] = []) => `[[entry]]\nid = ${id}\ntype = "story"\ntitle = ${JSON.stringify(title)}\nafter = ${JSON.stringify(after)}\n`;
const step = (snapshot: BmadWorkflowSnapshot, skill: string) => snapshot.steps.find(item => snapshot.nodes.some(node => node.id === item.id && node.skill === skill))!;
const candidateSkill = (snapshot: BmadWorkflowSnapshot, storyId: string) =>
  snapshot.nodes.find(node => snapshot.currentCandidates.some(candidate => candidate.storyId === storyId && candidate.stepId === node.id))?.skill;

async function write(root: string, relative: string, content: string): Promise<void> {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

async function install(root: string): Promise<void> {
  await write(root, CORE_RECORD, record('core-tools'));
  await write(root, METHOD_RECORD, record('method'));
  await write(root, '_bmad/config.toml', fixtureConfig());
  for (const relative of [
    '_bmad/scripts/config_utils.py', '_bmad/scripts/resolve_config.py', RENDERER,
    '_bmad/method/scripts/tickets.py', '_bmad/method/scripts/spec_lint.py', '_bmad/method/scripts/frontmatter.py'
  ]) await write(root, relative, 'raise RuntimeError("observer must not execute workspace scripts")\n');
  for (const node of parseBmadCatalog(CATALOG)) await write(root, `.agents/skills/${node.skill}/SKILL.md`, `# ${node.skill}\n`);
}

async function fixture(run: (root: string) => Promise<void>, installed = true): Promise<void> {
  const parent = await fs.realpath(os.tmpdir());
  const root = await fs.realpath(await fs.mkdtemp(path.join(parent, 'bmad-observer-')));
  try {
    if (installed) await install(root);
    await run(root);
  } finally {
    assert.equal(path.dirname(root), parent);
    assert.ok(path.basename(root).startsWith('bmad-observer-'));
    await fs.rm(root, { recursive: true, force: true });
  }
}
const read = (root?: string, extra: Partial<Parameters<typeof readBmadWorkflow>[0]> = {}) =>
  readBmadWorkflow({ root, bundledCatalog: CATALOG, ...extra });

test('BMAD guidance parses the pinned CSV and retains native skills and phases', async () => {
  const nodes = parseBmadCatalog(CATALOG);
  assert.equal(nodes.length, 24);
  assert.ok(nodes.some(node => node.skill === 'bmad-agent-po' && node.phase === 'plan'));
  assert.ok(nodes.some(node => node.skill === 'bmad-build-auto' && node.phase === 'implement'));
  assert.ok(nodes.every(node => !node.action && node.skill !== 'bmad-help'));
  assert.throws(() => parseBmadCatalog(CATALOG + '\n"unfinished'), /寫完/);
  const snapshot = await read();
  assert.equal(snapshot.catalogSource, 'guidance');
  assert.deepEqual(snapshot.phases.map(phase => phase.id), ['analyze', 'plan', 'implement', 'validate', 'anytime']);
});

test('native Codex module records, runtime and skill metadata establish a verified installation', async () => {
  await fixture(async root => {
    await write(root, '.agents/skills/bmad-build/bmod.toml', '[skill]\nrecommended_skills = ["bmad", { skill = "bmad-agent-po" }]\n' +
      '[skill.help]\nphase = "implement"\nwhen = "Observed native help"\nafter = ["bmad-code-review"]\n');
    const snapshot = await read(root);
    assert.equal(snapshot.version, '7.2.0');
    assert.equal(snapshot.guidanceVersion, '7.2.0');
    assert.equal(snapshot.compatibility, 'verified');
    assert.equal(snapshot.installation.state, 'ready');
    assert.equal(snapshot.codex.state, 'ready');
    assert.equal(snapshot.catalogSource, 'installed');
    assert.equal(snapshot.outputRoot, path.join(root, OUTPUT));
    const build = snapshot.nodes.find(node => node.skill === 'bmad-build')!;
    const review = snapshot.nodes.find(node => node.skill === 'bmad-code-review')!;
    assert.equal(build.description, 'Observed native help');
    assert.ok(snapshot.edges.some(edge => edge.from === build.id && edge.to === review.id));
    for (const folder of ['.agents/skills/bmod-method', '.agents/skills/bmad', '_bmad/method/scripts']) {
      assert.ok(snapshot.watchDirectories.includes(path.join(root, folder)), folder);
    }
  });
});

test('empty, legacy, incomplete and future installations report distinct readiness', async () => {
  await fixture(async root => {
    const empty = await read(root);
    assert.equal(empty.installation.state, 'missing');
    assert.equal(empty.catalogSource, 'guidance');
    assert.deepEqual(await fs.readdir(root), []);
    await write(root, LEGACY_MANIFEST, 'installation:\n  version: 6.12.4\n');
    await write(root, '_bmad-output/implementation-artifacts/sprint-status.yaml', 'development_status:\n  1-1-old: done\n');
    const legacy = await read(root);
    assert.equal(legacy.version, '6.12.4');
    assert.equal(legacy.compatibility, 'unsupported');
    assert.equal(legacy.installation.state, 'unsupported');
    assert.deepEqual(legacy.stories, []);
    await install(root);
    await write(root, METHOD_RECORD, record('method', '7.1.0'));
    const mismatch = await read(root);
    assert.equal(mismatch.installation.state, 'partial');
    assert.equal(mismatch.compatibility, 'unverified');
    await write(root, CORE_RECORD, record('core-tools', '7.1.0'));
    const unverified = await read(root);
    assert.equal(unverified.installation.state, 'ready');
    assert.equal(unverified.compatibility, 'unverified');
    await write(root, METHOD_RECORD, record('method', '8.1.0'));
    const future = await read(root);
    assert.equal(future.installation.state, 'unsupported');
    assert.equal(future.catalogSource, 'guidance');
  }, false);
});

test('missing runtime and missing Codex skill files each prevent their own readiness claim', async () => {
  await fixture(async root => {
    await fs.unlink(path.join(root, RENDERER));
    let snapshot = await read(root);
    assert.equal(snapshot.installation.state, 'partial');
    assert.equal(snapshot.outputRoot, undefined);
    assert.equal(snapshot.codex.state, 'ready');
    await write(root, RENDERER, '# restored');
    await fs.unlink(path.join(root, '.agents/skills/bmad-build/SKILL.md'));
    snapshot = await read(root);
    assert.equal(snapshot.installation.state, 'ready');
    assert.equal(snapshot.codex.state, 'partial');
    assert.ok(!snapshot.codex.skills.includes('bmad-build'));
    assert.ok(!snapshot.nodes.some(node => node.skill === 'bmad-build'));
  });
});

test('invalid module, central config and ticket TOML each recover after correction', async () => {
  await fixture(async root => {
    for (const [file, source, diagnostic] of [
      [METHOD_RECORD, record('method'), 'module-invalid'],
      ['_bmad/config.toml', fixtureConfig(), 'config-invalid'],
      [EPIC_TICKETS + '/tickets.toml', entry(1, 'First ticket'), 'ticket-inventory-invalid']
    ]) {
      await write(root, file, '[unfinished');
      const invalid = await read(root);
      assert.equal(invalid.observation.state, 'error', file);
      assert.ok(invalid.diagnostics.some(item => item.code === diagnostic), file);
      assert.equal(invalid.observation.lastSuccessfulAt, undefined);
      await write(root, file, source);
      const fixed = await read(root);
      assert.equal(fixed.installation.state, 'ready', file);
      assert.equal(fixed.observation.state, 'paused', file);
      assert.ok(fixed.observation.lastSuccessfulAt, file);
    }
  });
});

test('v7 configuration respects local precedence and watches uncreated output and initiative ancestors', async () => {
  await fixture(async root => {
    const active = 'program-shop/tickets/initiative-checkout';
    await write(root, '_bmad/config.toml', fixtureConfig('base', 'epic-base'));
    await write(root, '_bmad/config.user.toml', fixtureConfig('retired'));
    await write(root, '_bmad/custom/config.toml', fixtureConfig('{project-root}/generated/team', 'epic-team'));
    await write(root, '_bmad/custom/config.user.toml', `[core]\nactive_initiative = "${active}"\n`);
    await fs.mkdir(path.join(root, 'generated'));
    const snapshot = await read(root);
    assert.equal(snapshot.outputRoot, path.join(root, 'generated/team'));
    assert.equal(snapshot.activeInitiative, active);
    assert.ok(snapshot.watchDirectories.includes(path.join(root, 'generated')));
    assert.ok(snapshot.watchDirectories.includes(path.join(root, 'generated/team', active, 'tickets')));
    assert.ok(!snapshot.watchDirectories.includes(path.join(root, 'retired')));
  });
});

test('verified v7 tickets join by scope and normalized ID and expose native review before done', async () => {
  await fixture(async root => {
    await write(root, '_bmad/config.toml', fixtureConfig(OUTPUT, INITIATIVE));
    await write(root, `${OUTPUT}/${INITIATIVE}/tickets/tickets.toml`, '[[epic]]\nid = 1\nslug = "epic-pricing"\n[[epic]]\nid = 2\nslug = "epic-cart"\n');
    await write(root, `${EPIC_TICKETS}/tickets.toml`, entry(10, 'Pricing entry') + entry(11, 'Unpulled ticket', [10]));
    await write(root, `${EPIC_TICKETS}/story-pricing.md`, front('type: story\nid: 10\ntitle: Refined pricing\nstatus: draft'));
    await write(root, `${EPIC_TICKETS}/story-renamed-plan.md`, plan('built', "'010'"));
    await write(root, `${OUTPUT}/${INITIATIVE}/tickets/epic-cart/tickets/tickets.toml`, entry(10, 'Cart entry'));
    let snapshot = await read(root);
    assert.equal(snapshot.stories.length, 3);
    const built = snapshot.stories.find(story => story.label === 'Refined pricing')!;
    const unpulled = snapshot.stories.find(story => story.label === 'Unpulled ticket')!;
    const cart = snapshot.stories.find(story => story.label === 'Cart entry')!;
    assert.equal(built.nativeStatus, 'built');
    assert.equal(built.path, path.join(root, EPIC_TICKETS, 'story-renamed-plan.md'));
    assert.equal(built.ticketRef, '1.10');
    assert.equal(built.ticketScope, path.join(root, OUTPUT, INITIATIVE));
    assert.equal(candidateSkill(snapshot, built.id), 'bmad-code-review');
    assert.equal(step(snapshot, 'bmad-build').status, 'review');
    assert.equal(cart.ticketRef, '2.10');
    assert.notEqual(cart.id, built.id);
    assert.equal(unpulled.status, 'planned');
    assert.equal(unpulled.path, path.join(root, EPIC_TICKETS, 'tickets.toml'));
    assert.equal(candidateSkill(snapshot, unpulled.id), 'bmad-agent-po');
    await write(root, `${EPIC_TICKETS}/story-renamed-plan.md`, plan('done', '10'));
    snapshot = await read(root);
    assert.equal(snapshot.stories.find(story => story.id === built.id)?.status, 'done');
    assert.equal(candidateSkill(snapshot, built.id), undefined);
    assert.equal(step(snapshot, 'bmad-build').status, 'complete');
  });
});

test('standalone backlog tickets join their plans by filename stem and keep dropped terminal', async () => {
  await fixture(async root => {
    await write(root, `${OUTPUT}/backlog/bug-price.md`, front('type: bug\ntitle: Incorrect price'));
    await write(root, `${OUTPUT}/backlog/bug-price-plan.md`, plan('dropped', 'bug-price'));
    const snapshot = await read(root);
    assert.equal(snapshot.activeInitiative, undefined);
    assert.equal(snapshot.stories.length, 1);
    const [ticket] = snapshot.stories;
    assert.equal(ticket.ticketRef, 'bug-price');
    assert.equal(ticket.nativeStatus, 'dropped');
    assert.equal(ticket.inventoryPath, undefined);
    assert.equal(step(snapshot, 'bmad-build').status, 'dropped');
    assert.equal(candidateSkill(snapshot, ticket.id), undefined);
  });
});

test('blocked and ambiguous tickets never present a direct Build candidate', async () => {
  await fixture(async root => {
    await write(root, `${EPIC_TICKETS}/tickets.toml`, entry(1, 'Blocked ticket') + entry(2, 'Conflicting ticket'));
    await write(root, `${EPIC_TICKETS}/story-blocked-plan.md`, plan('blocked', '1', 'blocked_reason: awaiting a decision'));
    await write(root, `${EPIC_TICKETS}/story-two-plan.md`, plan('built', '2'));
    await write(root, `${EPIC_TICKETS}/story-duplicate-plan.md`, plan('done', '"02"'));
    await write(root, `${EPIC_TICKETS}/story-orphan-plan.md`, plan('draft', '3'));
    const snapshot = await read(root);
    const [blocked, conflict] = snapshot.stories;
    assert.equal(blocked.nativeStatus, 'blocked');
    assert.match(blocked.reason, /awaiting a decision/);
    assert.equal(candidateSkill(snapshot, blocked.id), 'bmad-agent-po');
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.ticketRef, undefined);
    assert.equal(conflict.planPath, undefined);
    assert.equal(candidateSkill(snapshot, conflict.id), 'bmad-agent-po');
    assert.ok(snapshot.diagnostics.some(item => item.code === 'ticket-plan-unmatched'));
    assert.ok(!snapshot.currentCandidates.some(candidate => candidate.artifactId));
  });
});

test('native Auto results retain blocked and review states and ignore legacy Build records', async () => {
  await fixture(async root => {
    await write(root, `${OUTPUT}/plan-auto.md`, plan('blocked', "''", 'followup_review_recommended: false\nblocked_reason: no subagents'));
    await write(root, `${OUTPUT}/specs/old/spec-old.md`, front('status: done'));
    let snapshot = await read(root);
    const auto = step(snapshot, 'bmad-build-auto');
    assert.equal(auto.artifacts[0].nativeStatus, 'blocked');
    assert.equal(auto.status, 'blocked');
    assert.ok(snapshot.currentCandidates.some(candidate => candidate.blockedArtifactId === auto.artifacts[0].id));
    assert.equal(step(snapshot, 'bmad-build').status, 'not-observed');
    await write(root, `${OUTPUT}/plan-auto.md`, plan('built', "''", 'followup_review_recommended: true'));
    snapshot = await read(root);
    assert.equal(step(snapshot, 'bmad-build-auto').status, 'review');
    assert.ok(snapshot.recommendations.some(item => item.stepId === step(snapshot, 'bmad-code-review').id));
  });
});

test('linked plan rejects unknown status without inferring completion from a heading', async () => {
  await fixture(async root => {
    await write(root, `${EPIC_TICKETS}/tickets.toml`, entry(1, 'Unknown ticket'));
    await write(root, `${EPIC_TICKETS}/story-unknown-plan.md`, plan('fictional', '1') + '\n## Code Review\nstatus: done\n');
    const snapshot = await read(root);
    const [ticket] = snapshot.stories;
    assert.equal(ticket.status, 'error');
    assert.equal(ticket.association, 'unconfirmed');
    assert.equal(ticket.ticketRef, undefined);
    assert.ok(snapshot.diagnostics.some(item => item.code === 'ticket-status-invalid'));
    assert.equal(step(snapshot, 'bmad-build').status, 'error');
    assert.equal(candidateSkill(snapshot, ticket.id), 'bmad-agent-po');
  });
});

test('Host captures add immutable v7 plans while live paths take priority', async () => {
  await fixture(async root => fixture(async saved => {
    await write(root, `${OUTPUT}/plan-shared.md`, plan('built'));
    await write(saved, `${OUTPUT}/plan-shared.md`, plan('done'));
    await write(saved, `${OUTPUT}/plan-saved.md`, plan('in-progress'));
    const snapshot = await read(root, { persistedArtifactRoots: [saved] });
    const artifacts = step(snapshot, 'bmad-build').artifacts;
    assert.deepEqual(artifacts.map(artifact => artifact.nativeStatus), ['built', 'in-progress']);
    assert.deepEqual(snapshot.persistedArtifactRoots, [saved]);
    assert.ok(artifacts[1].relativePath.startsWith('任務成果/'));
    assert.ok(!snapshot.watchDirectories.includes(saved));
  }, false));
});

test('ticket evidence revision is stable without edits and changes when a plan or dependency changes', async () => {
  await fixture(async root => {
    const cache = new BmadReadCache();
    const inventory = `${EPIC_TICKETS}/tickets.toml`;
    await write(root, inventory, entry(1, 'One') + entry(2, 'Two'));
    const first = await read(root, { cache });
    const repeated = await read(root, { cache });
    assert.equal(repeated.revision, first.revision);
    await write(root, inventory, entry(1, 'One') + entry(2, 'Two', [1]));
    const changed = await read(root, { cache });
    assert.notEqual(changed.revision, first.revision);
    assert.deepEqual(changed.stories.map(ticket => ticket.id), first.stories.map(ticket => ticket.id));
    await write(root, `${EPIC_TICKETS}/story-one-plan.md`, plan('in-progress', '1'));
    const planAdded = await read(root, { cache });
    assert.notEqual(planAdded.revision, changed.revision);
    assert.equal(planAdded.stories[0].nativeStatus, 'in-progress');
  });
});

test('output root escape, an active initiative escape and a junction are rejected', async () => {
  await fixture(async root => fixture(async unrelated => {
    await write(unrelated, 'plan-other.md', plan('done'));
    await write(root, '_bmad/config.toml', fixtureConfig(unrelated));
    let snapshot = await read(root);
    assert.equal(snapshot.outputRoot, undefined);
    assert.ok(snapshot.diagnostics.some(item => item.code === 'output-outside-root'));
    await write(root, '_bmad/config.toml', fixtureConfig(OUTPUT, '../epic-hidden'));
    snapshot = await read(root);
    assert.equal(snapshot.installation.state, 'error');
    assert.equal(snapshot.activeInitiative, undefined);
    const junction = path.join(root, 'external-link');
    await fs.symlink(unrelated, junction, process.platform === 'win32' ? 'junction' : 'dir');
    await write(root, '_bmad/config.toml', fixtureConfig('external-link'));
    snapshot = await read(root);
    assert.equal(snapshot.outputRoot, undefined);
    assert.ok(snapshot.diagnostics.some(item => item.code === 'output-unsafe'));
    assert.equal(step(snapshot, 'bmad-build').artifacts.length, 0);
  }, false));
});

test('root output watches native folders and omits work from unrelated child repositories', async () => {
  await fixture(async root => {
    await write(root, '_bmad/config.toml', fixtureConfig('.'));
    await write(root, 'plan-own.md', plan('in-progress'));
    await write(root, 'other-repo/plan-other.md', plan('done'));
    await write(root, 'epic-local/tickets/tickets.toml', entry(1, 'Root ticket'));
    const snapshot = await read(root);
    assert.equal(snapshot.watchRootArtifacts, true);
    assert.equal(snapshot.outputRoot, root);
    assert.equal(snapshot.stories[0].label, 'Root ticket');
    assert.deepEqual(step(snapshot, 'bmad-build').artifacts.map(artifact => artifact.relativePath), ['plan-own.md']);
    assert.ok(!snapshot.watchDirectories.includes(path.join(root, 'other-repo')));
  });
});

test('aborted observation and incomplete or oversized files fail clearly', async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(read('/unused', { signal: abort.signal }), { name: 'AbortError' });
  await fixture(async root => {
    await write(root, `${OUTPUT}/plan-over-limit.md`, 'x'.repeat(9500));
    await write(root, `${OUTPUT}/plan-incomplete.md`, '---\nstatus: in-progress\n');
    const snapshot = await read(root, { maxArtifactBytes: 4096 });
    assert.equal(snapshot.observation.state, 'error');
    assert.ok(snapshot.diagnostics.some(item => item.code === 'read-failed' && item.path?.endsWith('plan-over-limit.md')));
    assert.ok(snapshot.diagnostics.some(item => item.code === 'ticket-file-invalid' && item.path?.endsWith('plan-incomplete.md')));
    assert.equal(step(snapshot, 'bmad-build').artifacts.length, 0);
  });
});
