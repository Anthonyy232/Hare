import { onDestroy } from 'svelte';

export function dismissal(clear: () => void, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
  }

  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
    cancel();
  });

  return {
    restart() {
      if (destroyed) return;
      cancel();
      timer = setTimeout(clear, delay);
    },
    dismiss() {
      cancel();
      clear();
    },
  };
}
