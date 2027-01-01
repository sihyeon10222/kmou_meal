/** Web-standard code only: the Telegram bot runs it inside a Supabase Edge Function. */
const API_URL = 'https://api.cron-job.org';
const REQUEST_TIMEOUT_MS = 15_000;

interface Job { jobId: number; enabled: boolean; url: string; schedule: { timezone: string; hours: number[]; minutes: number[]; mdays: number[]; months: number[]; wdays: number[] } }

/**
 * The two jobs at cron-job.org that start the workflows. Usually only their time of day is changed. The list leaves out
 * the jobs' headers, which hold the GitHub token they send, so this never sees it; `restore` replaces it.
 */
export class CronJobs {
  constructor(private readonly key: string, private readonly repo: string, private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  private async send(method: 'GET' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await this.request(`${API_URL}/${path}`, {
        method, headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch { throw new Error('cron-job.org에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.'); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const hint = response.status === 401 || response.status === 403 ? ' API 키를 확인하세요.' : response.status === 429 ? ' 오늘 쓸 수 있는 요청을 다 썼습니다.' : '';
      throw new Error(`cron-job.org 요청 실패: HTTP ${response.status}.${hint}`);
    }
    return response.json();
  }

  private async all(workflow: string): Promise<Job[]> {
    const { jobs } = await this.send('GET', 'jobs') as { jobs: Job[] };
    const path = `/repos/${this.repo}/actions/workflows/${workflow}/dispatches`.toLowerCase();
    return jobs.filter(job => URL.parse(job.url)?.pathname.toLowerCase() === path);
  }
  private async find(workflow: string): Promise<Job> {
    const found = await this.all(workflow);
    // Two jobs for one workflow would post at both times, whichever of them is moved.
    if (found.length !== 1) throw new Error(found.length ? `cron-job.org에 ${workflow}을 부르는 예약이 여러 개입니다. 하나만 남기세요.` : `cron-job.org에서 ${workflow}을 부르는 예약을 찾지 못했습니다.`);
    return found[0]!;
  }

  /** When the workflow starts every day in Korea (`22:00`); an error when it is switched off or anything but daily. */
  async daily(workflow: string): Promise<string> {
    const { enabled, schedule: { timezone, hours, minutes, mdays, months, wdays } } = await this.find(workflow);
    if (!enabled) throw new Error(`cron-job.org에서 ${workflow} 예약이 꺼져 있습니다. 사이트에서 켜세요.`);
    if (timezone !== 'Asia/Seoul' || [mdays, months, wdays].some(days => days.join() !== '-1') || hours.length !== 1 || minutes.length !== 1 || hours[0]! < 0 || minutes[0]! < 0) {
      throw new Error(`cron-job.org의 ${workflow} 예약이 매일 한 번이 아닙니다. 사이트에서 예약을 확인하세요.`);
    }
    return [hours[0], minutes[0]].map(part => String(part).padStart(2, '0')).join(':');
  }

  /**
   * Puts the whole job back as the documentation has it, with the bot's own GitHub token, and makes it anew when it is
   * gone: whatever was wrong with it, an expired token above all, is replaced. Any second job for the workflow is
   * switched off, since it would post twice.
   */
  async restore(workflow: string, title: string, time: string, token: string, inputs: Record<string, string>): Promise<void> {
    const [hour, minute] = time.split(':').map(Number) as [number, number], [first, ...others] = await this.all(workflow);
    const job = {
      enabled: true, title, url: `https://api.github.com/repos/${this.repo}/actions/workflows/${workflow}/dispatches`, requestMethod: 1, saveResponses: true,
      schedule: { timezone: 'Asia/Seoul', expiresAt: 0, hours: [hour], minutes: [minute], mdays: [-1], months: [-1], wdays: [-1] },
      extendedData: {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
        body: JSON.stringify({ ref: 'main', inputs }),
      },
    };
    if (first) await this.send('PATCH', `jobs/${first.jobId}`, { job }); else await this.send('PUT', 'jobs', { job });
    for (const { jobId, enabled } of others) if (enabled) await this.send('PATCH', `jobs/${jobId}`, { job: { enabled: false } });
    const now = (await this.all(workflow)).filter(({ enabled }) => enabled);
    if (now.length !== 1 || now[0]!.schedule.hours.join() !== String(hour) || now[0]!.schedule.minutes.join() !== String(minute)) throw new Error(`cron-job.org가 ${workflow} 예약을 저장하지 않았습니다. 사이트에서 예약을 확인하세요.`);
  }

  /** Has the workflow start every day at this time in Korea, and reads it back: a schedule that is wrong posts nothing. */
  async setDaily(workflow: string, time: string): Promise<void> {
    const [hour, minute] = time.split(':').map(Number) as [number, number];
    const { jobId } = await this.find(workflow);
    await this.send('PATCH', `jobs/${jobId}`, { job: { schedule: { timezone: 'Asia/Seoul', expiresAt: 0, hours: [hour], minutes: [minute], mdays: [-1], months: [-1], wdays: [-1] } } });
    if (await this.daily(workflow) !== time) throw new Error('cron-job.org가 새 시각을 저장하지 않았습니다. 사이트에서 예약을 확인하세요.');
  }
}
