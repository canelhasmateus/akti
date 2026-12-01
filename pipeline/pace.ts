export type Gate = <T>(job: () => Promise<T>) => Promise<T>

export function gate(gapMs: number | (() => number), wait: (ms: number) => Promise<void> = sleep): Gate {
  const gap = () => (typeof gapMs === 'number' ? gapMs : gapMs())
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job)
    tail = run.then(
      () => wait(gap()),
      () => wait(gap())
    )
    return run
  }
}

export function gates(gapMs: number): (name: string) => Gate {
  const made = new Map<string, Gate>()
  return (name) => {
    const found = made.get(name) ?? gate(gapMs)
    made.set(name, found)
    return found
  }
}

export async function pool<T>(tasks: T[], size: number, work: (task: T, index: number) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next++
      await work(tasks[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker))
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
