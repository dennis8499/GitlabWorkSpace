import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWikiGuidePrompt } from '../../src/webview/codebaseWikiGuideData';
import { getSkillGuideCards, restoreSkillGuideState, skillGuideTools, type SkillGuideState } from '../../src/webview/skillsGuideData';
import { describeAction } from '../../src/workspace/actionPolicy';

test('unknown saved tools and inputs restore to Query without mixing supported inputs', () => {
  const id = 'unknown-card';
  const saved = { tool: 'unknown-tool', selections: { 'unknown-tool': id, 'codebase-wiki': id },
    inputs: { [`${id}.task`]: 'retired task', 'query.question': 'saved question', 'merge-repo.repo': 'service' } };
  const state = restoreSkillGuideState(saved as unknown as SkillGuideState);
  assert.equal(state.tool, 'codebase-wiki');
  assert.equal(state.selections['codebase-wiki'], 'query');
  assert.equal(state.inputs['query.question'], 'saved question');
  assert.equal(state.inputs['merge-repo.repo'], 'service');
  assert.equal(state.inputs[`${id}.task`], undefined);
  assert.deepEqual(restoreSkillGuideState(state), state);
  assert.throws(() => buildWikiGuidePrompt(id, saved.inputs), /未知/);
  assert.deepEqual(skillGuideTools.map(tool => tool.id), ['codebase-wiki', 'merge-reviewer', 'release-reviewer', 'security-reviewer']);
  for (const profile of ['group', 'repository'] as const) {
    assert.equal(getSkillGuideCards(profile).length, 12);
  }
});

test('retired delivery and Issue task messages have no executable action policy', () => {
  for (const type of ['loadCommitReviewSessions', 'prepareDelivery', 'commitDelivery', 'pushDelivery', 'createDeliveryMergeRequest', 'copyWikiUpdatePrompt', 'copyAndOpenCodex']) {
    assert.throws(() => describeAction({ type }), /已移除/);
  }
});

test('an unknown active tool restores Query while retaining other Wiki drafts', () => {
  const saved = { tool: 'unknown-tool', selections: { 'unknown-tool': 'unknown-card', 'codebase-wiki': 'synthesis' },
    inputs: { 'synthesis.topic': 'saved analysis', 'query.question': 'saved question' } };
  const state = restoreSkillGuideState(saved as unknown as SkillGuideState);
  assert.equal(state.tool, 'codebase-wiki');
  assert.equal(state.selections['codebase-wiki'], 'query');
  assert.equal(state.inputs['synthesis.topic'], 'saved analysis');
  assert.deepEqual(restoreSkillGuideState(state), state);
});

test('retired cards fall back to Query without clearing active drafts or mutating saved user data', () => {
  for (const id of ['commit-draft', 'mr-precheck', 'ba-verification', 'business-analysis', 'system-analysis', 'system-design', 'notebooklm-export']) {
    const tool = ['commit-draft', 'mr-precheck'].includes(id) ? 'commit-reviewer' : 'codebase-wiki';
    const saved = { tool, selections: { [tool]: id }, inputs: { [id + '.path']: 'saved', 'query.question': '保留', 'release-review.head': 'next' } };
    const state = restoreSkillGuideState(saved as unknown as SkillGuideState);
    assert.equal(state.selections['codebase-wiki'], 'query');
    assert.equal(state.inputs[id + '.path'], undefined);
    assert.equal(state.inputs['query.question'], '保留');
    assert.equal(state.inputs['release-review.head'], 'next');
    assert.equal(saved.inputs[id + '.path'], 'saved');
  }
});
