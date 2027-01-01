import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CronJobs } from '../../../../src/clients/cron-job/schedule.js';

const daily = (hour: number, minute = 0) => ({ timezone: 'Asia/Seoul', expiresAt: 0, hours: [hour], minutes: [minute], mdays: [-1], months: [-1], wdays: [-1] });
const url = (workflow: string, repo = 'owner/repo') => `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
/** The account as cron-job.org keeps it. `deaf` accepts a change without making it. */
function account(jobs: Record<string, unknown>[], { deaf = false, status = 200 } = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const cron = new CronJobs('KEY', 'Owner/repo', async (address, init) => {
    const path = String(address).replace('https://api.cron-job.org/', ''), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init!.method!, path, ...(body ? { body } : {}) });
    if (status !== 200) return new Response('KEY', { status });
    if (init!.method === 'PATCH' && !deaf) Object.assign(jobs.find(job => `jobs/${job.jobId as number}` === path)!, body.job);
    return Response.json(init!.method === 'GET' ? { jobs, someFailed: false } : {});
  });
  return { cron, calls, jobs };
}
const both = () => [{ jobId: 1, enabled: true, url: url('daily.yml'), schedule: daily(22) }, { jobId: 2, enabled: true, url: url('weekly.yml'), schedule: daily(18) }, { jobId: 3, enabled: true, url: 'https://example.com/daily.yml', schedule: daily(3) }];

test('only the time of the asked job changes, and it is read back', async () => {
  const { cron, calls, jobs } = account(both());
  assert.deepEqual([await cron.daily('daily.yml'), await cron.daily('weekly.yml')], ['22:00', '18:00']);
  calls.length = 0;
  await cron.setDaily('daily.yml', '21:05');
  assert.deepEqual(calls, [{ method: 'GET', path: 'jobs' }, { method: 'PATCH', path: 'jobs/1', body: { job: { schedule: daily(21, 5) } } }, { method: 'GET', path: 'jobs' }], 'neither the job\'s address nor its headers are touched or read');
  assert.equal(await cron.daily('daily.yml'), '21:05');
  assert.deepEqual(jobs[1]!.schedule, daily(18));
});

test('a schedule that would not post as shown is an error, never taken for granted', async () => {
  await assert.rejects(account(both(), { deaf: true }).cron.setDaily('daily.yml', '21:00'), /새 시각을 저장하지 않았습니다/);
  const [story, weekly] = both();
  await assert.rejects(account([weekly!]).cron.daily('daily.yml'), /찾지 못했습니다/);
  await assert.rejects(account([{ ...story, url: url('daily.yml', 'someone/else') }]).cron.daily('daily.yml'), /찾지 못했습니다/);
  await assert.rejects(account([story!, { ...story, jobId: 9 }]).cron.setDaily('daily.yml', '21:00'), /여러 개/);
  await assert.rejects(account([{ ...story, enabled: false }]).cron.daily('daily.yml'), /꺼져 있습니다/);
  for (const change of [{ wdays: [1, 2] }, { hours: [-1] }, { minutes: [0, 30] }, { timezone: 'UTC' }]) await assert.rejects(account([{ ...story, schedule: { ...daily(22), ...change } }]).cron.daily('daily.yml'), /매일 한 번이 아닙니다/);
});

test('a refused key says what to check and is never repeated', async () => {
  await assert.rejects(account([], { status: 401 }).cron.daily('daily.yml'), (error: Error) => /HTTP 401\. API 키를 확인/.test(error.message) && !error.message.includes('KEY'));
  await assert.rejects(account([], { status: 429 }).cron.daily('daily.yml'), /다 썼습니다/);
  await assert.rejects(new CronJobs('KEY', 'o/r', async () => { throw new Error('KEY'); }).daily('daily.yml'), (error: Error) => /연결하지 못했습니다/.test(error.message) && !error.cause);
});

test('a broken schedule is put back whole with a working token, a lost one is made anew and a second one is switched off', async () => {
  const inputs = { preview: 'false' }, sent = (body: unknown) => (body as { job: { extendedData: { headers: Record<string, string>; body: string }; url: string; enabled: boolean; requestMethod: number } }).job;
  const [story, weekly] = both();
  const broken = account([{ ...story, enabled: false, schedule: daily(3) }, weekly!, { ...story, jobId: 9 }]);
  await broken.cron.restore('daily.yml', 'Story', '22:00', 'NEW', inputs);
  const job = sent(broken.calls[1]!.body);
  assert.deepEqual([broken.calls[1]!.method, broken.calls[1]!.path, job.enabled, job.requestMethod, job.extendedData.headers.Authorization, JSON.parse(job.extendedData.body)], ['PATCH', 'jobs/1', true, 1, 'Bearer NEW', { ref: 'main', inputs }]);
  assert.deepEqual(broken.calls[2], { method: 'PATCH', path: 'jobs/9', body: { job: { enabled: false } } });
  assert.equal(await broken.cron.daily('weekly.yml'), '18:00', 'the other schedule is left alone');

  const jobs = [weekly!] as Record<string, unknown>[], made: string[] = [];
  const cron = new CronJobs('KEY', 'owner/repo', async (_, init) => {
    made.push(init!.method!);
    if (init!.method === 'PUT') jobs.push({ jobId: 7, ...(JSON.parse(String(init!.body)) as { job: object }).job });
    return Response.json(init!.method === 'GET' ? { jobs } : { jobId: 7 });
  });
  await cron.restore('daily.yml', 'Story', '21:30', 'NEW', inputs);
  assert.deepEqual(made, ['GET', 'PUT', 'GET']);
  assert.equal(await cron.daily('daily.yml'), '21:30');
  await assert.rejects(account(both(), { deaf: true }).cron.restore('daily.yml', 'Story', '21:00', 'NEW', inputs), /저장하지 않았습니다/);
});
