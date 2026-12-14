const API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 30_000;
const DEPENDABOT = 'dependabot[bot]';

/** A pull request Dependabot opened. `mergedAt` is set once it was merged. */
export interface DependabotPull { number: number; title: string; createdAt: string; mergedAt?: string }

interface RawPull { number: number; title: string; created_at: string; merged_at: string | null; user: { login: string } | null }

async function pulls(repo: string, token: string, query: string): Promise<DependabotPull[]> {
  const response = await fetch(`${API_URL}/repos/${repo}/pulls?${query}&per_page=100`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`GitHub PR 조회 실패: HTTP ${response.status}`);
  }
  return (await response.json() as RawPull[]).filter(pull => pull.user?.login === DEPENDABOT).map(pull => ({
    number: pull.number, title: pull.title, createdAt: pull.created_at, ...(pull.merged_at ? { mergedAt: pull.merged_at } : {}),
  }));
}

/** Dependabot's open pull requests, and its most recently merged one among the latest closed pull requests. */
export async function dependabotPulls(repo: string, token: string): Promise<{ open: DependabotPull[]; lastMerged?: DependabotPull }> {
  const [open, closed] = await Promise.all([
    pulls(repo, token, 'state=open'), pulls(repo, token, 'state=closed&sort=updated&direction=desc'),
  ]);
  const lastMerged = closed.filter(pull => pull.mergedAt).sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!))[0];
  return { open, ...(lastMerged ? { lastMerged } : {}) };
}
