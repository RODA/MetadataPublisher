/** Runs asynchronous work only while its renderer lifecycle owner remains current. */

import type { LifecycleOwner } from './lifecycleOwners';

const pendingMutations = new Set<Promise<OwnedMutationResult<unknown>>>();

export const waitForPendingRendererMutations = async (): Promise<void> => {
  while (pendingMutations.size) {
    const outcomes = await Promise.all([...pendingMutations]);
    if (outcomes.some(outcome => outcome.status !== 'committed')) {
      throw new Error('renderer-edit-flush-failed');
    }
  }
};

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

const executeOwnedMutation = async <T>(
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

export const runOwnedMutation = <T>(
  owner: LifecycleOwner,
  options: OwnedMutationOptions<T>,
): Promise<OwnedMutationResult<T>> => {
  const result = executeOwnedMutation(owner, options);
  pendingMutations.add(result);
  void result.then(() => pendingMutations.delete(result), () => pendingMutations.delete(result));
  return result;
};
