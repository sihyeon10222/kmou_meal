/** The GitHub account that operator notices mention, so they arrive as notifications. */
export const OPERATOR = 'sihyeon10222';

const API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 30_000;

async function request(path: string, method: 'GET' | 'POST', token: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`GitHub 이슈 알림 실패: HTTP ${response.status}`);
  }
  return response.json();
}

/** Minimal GitHub Issues client for operator notifications. */
export class GitHubIssues {
  constructor(private readonly repo: string, private readonly token: string) {}

  /** Returns the issue with this exact title, creating it when none exists. */
  async findOrCreate(title: string, body: string, assignees: string[]): Promise<number> {
    for (let page = 1; ; page++) {
      const issues = await request(`/repos/${this.repo}/issues?state=all&per_page=100&page=${page}`, 'GET', this.token) as { number: number; title: string; pull_request?: unknown }[];
      const existing = issues.find(issue => !issue.pull_request && issue.title === title);
      if (existing) return existing.number;
      if (issues.length < 100) break;
    }
    const issue = await request(`/repos/${this.repo}/issues`, 'POST', this.token, { title, body, assignees }) as { number: number };
    return issue.number;
  }

  async hasComment(number: number, marker: string): Promise<boolean> {
    for (let page = 1; ; page++) {
      const comments = await request(`/repos/${this.repo}/issues/${number}/comments?per_page=100&page=${page}`, 'GET', this.token) as { body: string }[];
      if (comments.some(comment => comment.body.includes(marker))) return true;
      if (comments.length < 100) return false;
    }
  }

  async comment(number: number, body: string): Promise<void> {
    await request(`/repos/${this.repo}/issues/${number}/comments`, 'POST', this.token, { body });
  }
}
