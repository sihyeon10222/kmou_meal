/** Web-standard code only: the Telegram bot runs it inside a Supabase Edge Function. */
const API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 20_000;

/** `title` is the run's own name, where daily.yml and weekly.yml mark a preview: GitHub never tells a run's inputs. */
export interface WorkflowRun { name: string; title: string; status: string; conclusion: string | null; createdAt: string; url: string }

/** The part of the GitHub Actions API the operator's bot needs: one repository variable, workflow runs. */
export class GitHubActions {
  constructor(private readonly repo: string, private readonly token: string, private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  // Without a version header GitHub serves its oldest supported version, so no date makes these calls stop working.
  private async send(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<Response> {
    try {
      return await this.request(`${API_URL}/repos/${this.repo}/actions/${path}`, {
        method, headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'kmou-meal-bot', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error('GitHub에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.');
    }
  }

  private async fail(action: string, response: Response): Promise<never> {
    await response.body?.cancel().catch(() => undefined);
    const hint = response.status === 401 ? ' 토큰이 만료됐거나 취소됐습니다.' : response.status === 403 || response.status === 404 ? ' 토큰 권한(Actions·Variables 쓰기)을 확인하세요.' : '';
    throw new Error(`${action} 실패: GitHub HTTP ${response.status}.${hint}`);
  }

  /** Undefined when the variable does not exist. */
  async readVariable(name: string): Promise<string | undefined> {
    const response = await this.send('GET', `variables/${name}`);
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!response.ok) return this.fail('설정 읽기', response);
    return (await response.json() as { value: string }).value;
  }

  async writeVariable(name: string, value: string): Promise<void> {
    let response = await this.send('PATCH', `variables/${name}`, { name, value });
    if (response.status === 404) response = await this.send('POST', 'variables', { name, value });
    if (!response.ok) await this.fail('설정 저장', response);
    await response.body?.cancel().catch(() => undefined);
  }

  async dispatch(workflow: string, inputs: Record<string, string>): Promise<void> {
    const response = await this.send('POST', `workflows/${workflow}/dispatches`, { ref: 'main', inputs });
    if (!response.ok) await this.fail('실행 요청', response);
    await response.body?.cancel().catch(() => undefined);
  }

  /** The latest runs of one workflow file, newest first. */
  async runs(workflow: string, count: number): Promise<WorkflowRun[]> {
    const response = await this.send('GET', `workflows/${workflow}/runs?per_page=${count}`);
    if (!response.ok) return this.fail('실행 기록 조회', response);
    const { workflow_runs } = await response.json() as { workflow_runs: { name: string; display_title: string; status: string; conclusion: string | null; created_at: string; html_url: string }[] };
    return workflow_runs.map(run => ({ name: run.name, title: run.display_title, status: run.status, conclusion: run.conclusion, createdAt: run.created_at, url: run.html_url }));
  }
}
