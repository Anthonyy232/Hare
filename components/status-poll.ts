import { onMount } from 'svelte';

export function pollStatus(refresh: (poll: boolean) => Promise<void>, paused: () => boolean) {
  let pending: Promise<void> | null = null;

  function load(poll = false): Promise<void> {
    pending ??= refresh(poll).finally(() => {
      pending = null;
    });
    return pending;
  }

  onMount(() => {
    const timer = setInterval(() => {
      if (!paused()) void load(true);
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
