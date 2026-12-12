import { onMount } from 'svelte';

export function pollStatus(refresh: () => Promise<void>, paused: () => boolean) {
  let pending: Promise<void> | null = null;

  function load(): Promise<void> {
    pending ??= refresh().finally(() => {
      pending = null;
    });
    return pending;
  }

  onMount(() => {
    const timer = setInterval(() => {
      if (!paused()) void load();
    }, 1500);
    return () => clearInterval(timer);
  });

  return {
    load,
    get pending() {
      return pending;
    },
  };
}
