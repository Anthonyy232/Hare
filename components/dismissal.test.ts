import { onDestroy } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dismissal } from './dismissal';

vi.mock('svelte', () => ({ onDestroy: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('restarts the full delay even when the message is unchanged', () => {
  const clear = vi.fn();
  const feedback = dismissal(clear, 100);
  feedback.restart();
  vi.advanceTimersByTime(75);
  feedback.restart();
  vi.advanceTimersByTime(99);
  expect(clear).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(clear).toHaveBeenCalledOnce();
});

it('dismisses immediately without clearing again later', () => {
  const clear = vi.fn();
  const feedback = dismissal(clear, 100);
  feedback.restart();
  feedback.dismiss();
  expect(clear).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(clear).toHaveBeenCalledOnce();
});

it('cancels pending dismissal on teardown', () => {
  const clear = vi.fn();
  dismissal(clear, 100).restart();
  const [[destroy]] = vi.mocked(onDestroy).mock.calls;
  destroy();
  vi.runAllTimers();
  expect(clear).not.toHaveBeenCalled();
});

it('ignores a restart from an async operation that finishes after teardown', () => {
  const clear = vi.fn();
  const feedback = dismissal(clear, 100);
  const [[destroy]] = vi.mocked(onDestroy).mock.calls;
  destroy();
  feedback.restart();
  expect(vi.getTimerCount()).toBe(0);
});
