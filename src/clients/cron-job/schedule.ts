/** Web-standard code only: the Telegram bot runs it inside a Supabase Edge Function. */
const API_URL = 'https://api.cron-job.org';
const REQUEST_TIMEOUT_MS = 15_000;

interface Job { jobId: number; enabled: boolean; url: string; schedule: { timezone: string; hours: number[]; minutes: number[]; mdays: number[]; months: number[]; wdays: number[] } }

/**
 * The two jobs at cron-job.org that start the workflows. Only their time of day is ever changed. The list leaves out
 * the jobs' headers, which hold the GitHub token they send, so this never sees it.
 */
export class CronJobs {
  constructor(private readonly key: string, private readonly repo: string, private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  private async send(method: 'GET' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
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

  private async find(workflow: string): Promise<Job> {
    const { jobs } = await this.send('GET', 'jobs') as { jobs: Job[] };
    const path = `/repos/${this.repo}/actions/workflows/${workflow}/dispatches`.toLowerCase();
    const found = jobs.filter(job => URL.parse(job.url)?.pathname.toLowerCase() === path);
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

  /** Has the workflow start every day at this time in Korea, and reads it back: a schedule that is wrong posts nothing. */
  async setDaily(workflow: string, time: string): Promise<void> {
    const [hour, minute] = time.split(':').map(Number) as [number, number];
    const { jobId } = await this.find(workflow);
    await this.send('PATCH', `jobs/${jobId}`, { job: { schedule: { timezone: 'Asia/Seoul', expiresAt: 0, hours: [hour], minutes: [minute], mdays: [-1], months: [-1], wdays: [-1] } } });
    if (await this.daily(workflow) !== time) throw new Error('cron-job.org가 새 시각을 저장하지 않았습니다. 사이트에서 예약을 확인하세요.');
  }
}
