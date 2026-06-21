/** Runs asynchronous work only while its renderer lifecycle owner remains current. */

import type { LifecycleOwner } from './lifecycleOwners';

export type OwnedTaskResult<T> =
  | { status: 'completed'; value: T }
  | { status: 'failed'; error: unknown }
  | { status: 'stale' };

export const runOwnedTask = async <T>(
  owner: LifecycleOwner,
  execute: (signal: AbortSignal) => Promise<T>,
): Promise<OwnedTaskResult<T>> => {
  if (owner.signal.aborted) return { status: 'stale' };
  try {
    const value = await execute(owner.signal);
    return owner.signal.aborted
      ? { status: 'stale' }
      : { status: 'completed', value };
  } catch (error) {
    return owner.signal.aborted
      ? { status: 'stale' }
      : { status: 'failed', error };
  }
};

export type OwnedMutationResult<T> =
  | { status: 'committed'; value: T }
  | { status: 'rejected'; value: T }
  | { status: 'failed'; error: unknown }
  | { status: 'stale' };

export type OwnedMutationOptions<T> = {
  execute: (signal: AbortSignal) => Promise<T>;
  isSuccess: (value: T) => boolean;
  commit: (value: T) => void;
  reject?: (value: T) => void;
  fail?: (error: unknown) => void;
};

export const runOwnedMutation = async <T>(
  owner: LifecycleOwner,
  options: OwnedMutationOptions<T>,
): Promise<OwnedMutationResult<T>> => {
  const task = await runOwnedTask(owner, options.execute);
  if (task.status !== 'completed') {
    if (task.status === 'failed') options.fail?.(task.error);
    return task;
  }
  if (!options.isSuccess(task.value)) {
    options.reject?.(task.value);
    return { status: 'rejected', value: task.value };
  }
  options.commit(task.value);
  return { status: 'committed', value: task.value };
};
