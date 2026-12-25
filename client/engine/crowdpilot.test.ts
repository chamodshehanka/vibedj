import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CrowdRules, VOTE, voteDue } from './crowdpilot';

test('Hype and Chill lean the next two picks, then wear off', () => {
  const c = new CrowdRules();
  assert.ok(c.apply(VOTE.hype, 0, 4, 90).ok);
  assert.equal(c.leaning(4)?.vibe, 'building'); assert.equal(c.leaning(5)?.vibe, 'building'); assert.equal(c.leaning(6), null);
  c.apply(VOTE.chill, 0, 6, 90); assert.equal(c.leaning(6)?.vibe, 'calm');
});

test('Drop asks for one drop', () => {
  const c = new CrowdRules(); c.apply(VOTE.drop, 0, 2, 90);
  assert.equal(c.leaning(2)?.drop, true); assert.equal(c.leaning(3), null);
});

test('Next song waits for a minute of the song, and skips at most once every 5 minutes', () => {
  const c = new CrowdRules();
  assert.equal(c.apply(VOTE.next, 100, 3, 30).skip, undefined, 'too early in the song');
  assert.equal(c.apply(VOTE.next, 100, 3, 61).skip, true);
  assert.equal(c.apply(VOTE.next, 200, 4, 120).skip, undefined, 'cooldown');
  assert.equal(c.apply(VOTE.next, 401, 5, 120).skip, true);
});

test('sections can ignore votes', () => {
  const c = new CrowdRules(); assert.equal(c.apply(VOTE.hype, 0, 1, 90, false).ok, false); assert.equal(c.leaning(1), null);
});

test('votes open by themselves every so many songs, once each time', () => {
  assert.equal(voteDue(3, 3, 0), true); assert.equal(voteDue(3, 3, 3), false); assert.equal(voteDue(4, 3, 3), false);
  assert.equal(voteDue(6, 3, 3), true); assert.equal(voteDue(6, undefined, 0), false); assert.equal(voteDue(6, 3, 0, false), false);
});
