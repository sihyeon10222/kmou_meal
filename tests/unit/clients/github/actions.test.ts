import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubActions } from '../../../../src/clients/github/actions.js';

test('the settings variable is read, replaced, and created when it does not exist yet', async () => {
  const calls: string[] = [];
  let value: string | undefined;
  const actions = new GitHubActions('owner/repo', 'token', async (url, init) => {
    const method = init?.method ?? 'GET', path = String(url).replace('https://api.github.com/repos/owner/repo/actions/', '');
    calls.push(`${method} ${path}`);
    assert.ok(!('X-GitHub-Api-Version' in (init!.headers as Record<string, string>)), 'no dated API version to outlive');
    if (method === 'GET') return value === undefined ? new Response(null, { status: 404 }) : Response.json({ value });
    if (method === 'PATCH' && value === undefined) return new Response(null, { status: 404 });
    value = JSON.parse(String(init!.body)).value;
    return new Response(null, { status: method === 'POST' ? 201 : 204 });
  });
  assert.equal(await actions.readVariable('KMOU_SETTINGS'), undefined);
  await actions.writeVariable('KMOU_SETTINGS', '{}');
  await actions.writeVariable('KMOU_SETTINGS', '{"notify":"all"}');
  assert.equal(await actions.readVariable('KMOU_SETTINGS'), '{"notify":"all"}');
  assert.deepEqual(calls.slice(1, 4), ['PATCH variables/KMOU_SETTINGS', 'POST variables', 'PATCH variables/KMOU_SETTINGS']);
});

test('a refused request says what to check', async () => {
  const refused = (status: number) => new GitHubActions('owner/repo', 'token', async () => new Response('{}', { status }));
  await assert.rejects(refused(401).readVariable('X'), /HTTP 401.*만료됐거나/);
  await assert.rejects(refused(403).writeVariable('X', '1'), /HTTP 403.*Variables/);
  await assert.rejects(refused(422).dispatch('preview.yml', {}), /HTTP 422/);
  await assert.rejects(new GitHubActions('owner/repo', 'token', async () => { throw new Error('Bearer token'); }).runs('daily.yml', 1), (error: Error) => !error.message.includes('Bearer'));
  for (const status of [200, 204]) await new GitHubActions('owner/repo', 'token', async () => new Response(null, { status })).dispatch('preview.yml', { kind: 'story' });
});
