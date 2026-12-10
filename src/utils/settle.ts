/**
 * Like Promise.all, but waits for every task before rethrowing the first failure, so no task
 * keeps running (or writing a record) in the background after the caller has moved on.
 */
export async function allDone<T extends readonly unknown[] | []>(tasks: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const results = await Promise.allSettled(tasks);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  return results.map(result => (result as PromiseFulfilledResult<unknown>).value) as { -readonly [K in keyof T]: Awaited<T[K]> };
}
