process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
const { isFunded, isStage, learn } = await import('../server/funded.js'), { isListed } = await import('../server/listed.js');

test('VC-funded startups are recognised, public companies and others are not', () => {
  for (const c of ['OpenAI', 'Stripe', 'Databricks', 'Notion', 'Ramp', 'Scale AI', 'Perplexity', 'Baseten', 'Vanta, Inc.']) assert.ok(isFunded(c), c);
  for (const c of ['Google', 'Reddit', 'Anthropic', 'Waymo', 'New Relic', 'Anyscale', 'Best Staffing', '', null]) assert.ok(!isFunded(c), String(c));
  assert.ok(isListed('Anthropic')); assert.ok(isListed('Planet Labs'));
});
test('funding stages from TheirStack are remembered', () => {
  assert.ok(isStage('series_a') && isStage('seed')); for (const s of ['post_ipo_equity', 'private_equity', 'grant', null]) assert.ok(!isStage(s));
  assert.ok(!isFunded('Quiet Rocket')); learn(['Quiet Rocket Inc', 'Google']); assert.ok(isFunded('Quiet Rocket')); assert.ok(!isFunded('Google'));
});
