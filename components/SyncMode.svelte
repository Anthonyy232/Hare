<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import type { HareMessage } from '../lib/messages';
  import { sendToBackground } from '../lib/messaging';
  import { formatStep, offsetLabel } from '../lib/sync/format';
  import { MPV_TAB_ID, NUDGE_STEPS, type SyncCandidate, type SyncStatusResponse } from '../lib/sync/types';
  import { pollStatus } from './status-poll';

  let { onExpandedChange }: { onExpandedChange: (expanded: boolean) => void } = $props();

  let syncStatus: SyncStatusResponse | null = $state(null);
  let candidates: SyncCandidate[] = $state([]);
  let selectedTabs: number[] = $state([]);
  let operation = $state<'scan' | 'start' | 'update' | null>(null);
  const loading = $derived(operation !== null);
  let showSetup = $state(false);
  let error: string | null = $state(null);
  let brokenIcons: number[] = $state([]);
  const active = $derived.by(() => (syncStatus?.active ? syncStatus : null));
  const offsetDisplay = $derived(offsetLabel(active?.bAheadOfASeconds ?? 0));
  const expanded = $derived(showSetup || active !== null);
  const message = $derived(
    error ?? (showSetup && !loading && candidates.length < 2 ? 'Play media in at least two tabs to sync them.' : null),
  );
  $effect(() => {
    onExpandedChange(expanded);
  });

  const scriptsFolder = navigator.userAgent.includes('Windows') ? '%APPDATA%\\mpv\\scripts' : '~/.config/mpv/scripts';
  let copied = $state(false);
  const mpvFound = $derived(candidates.some(candidate => candidate.tabId === MPV_TAB_ID));

  $effect(() => {
    if (!showSetup || mpvFound) return;
    const timer = setInterval(async () => {
      const found = await sendToBackground({ type: 'GET_MPV_CANDIDATE' }).catch(() => null);
      if (!found || 'error' in found || loading || mpvFound) return;
      candidates = [...candidates, found];
    }, 2000);
    return () => clearInterval(timer);
  });

  async function copyScriptsFolder() {
    error = null;
    try {
      await navigator.clipboard.writeText(scriptsFolder);
      copied = true;
    } catch {
      error = 'Could not copy the folder path. Select it and copy it instead.';
    }
  }

  const poll = pollStatus(refreshSyncStatus, () => loading);

  async function refreshSyncStatus() {
    const reply = await sendToBackground({ type: 'GET_SYNC_STATUS' }).catch(() => null);
    if (reply && !('error' in reply)) syncStatus = reply;
  }

  async function loadCandidates() {
    operation = 'scan';
    error = null;
    try {
      const reply = await sendToBackground({ type: 'GET_SYNC_CANDIDATES' });
      if ('error' in reply) throw new Error(reply.error);
      candidates = reply;
    } catch {
      error = 'Could not find tabs with media. Try again.';
      candidates = [];
    } finally {
      selectedTabs = selectedTabs.filter(id => candidates.some(candidate => candidate.tabId === id));
      operation = null;
    }
  }

  function toggleTab(tabId: number) {
    if (selectedTabs.includes(tabId)) {
      selectedTabs = selectedTabs.filter(id => id !== tabId);
    } else if (selectedTabs.length < 2) {
      selectedTabs = [...selectedTabs, tabId];
    }
  }

  async function startSync() {
    const started = await changeSync(
      { type: 'START_SYNC', payload: { tabIdA: selectedTabs[0], tabIdB: selectedTabs[1] } },
      'Could not start sync. Try again.',
    );
    if (started) {
      showSetup = false;
      selectedTabs = [];
    }
  }

  async function changeSync(
    message: Extract<HareMessage, { type: 'START_SYNC' | 'STOP_SYNC' | 'NUDGE_OFFSET' | 'SET_NUDGE_STEP' }>,
    failure = 'Could not update sync. Try again.',
  ): Promise<boolean> {
    operation = message.type === 'START_SYNC' ? 'start' : 'update';
    error = null;
    try {
      await poll.pending;
      const result = await sendToBackground(message);
      if (!result.success) throw new Error(result.error || failure);
      if (message.type === 'STOP_SYNC') syncStatus = null;
      await poll.load();
      return true;
    } catch (e) {
      error = e instanceof Error ? e.message : failure;
      return false;
    } finally {
      operation = null;
    }
  }

  async function changeNudgeStep(select: HTMLSelectElement) {
    await changeSync({ type: 'SET_NUDGE_STEP', payload: Number(select.value) });
    if (active) select.value = String(active.nudgeStep);
  }

  function openSetup() {
    showSetup = true;
    void loadCandidates();
  }

  function cancelSetup() {
    showSetup = false;
    selectedTabs = [];
    error = null;
  }

  onMount(() => {
    void poll.load();
  });
</script>

<section class="sync-section" aria-label="Sync mode">
  {#if message}
    <div class="sync-error" role="alert">{message}</div>
  {/if}
  {#if active}
    <div class="sync-active">
      <div class="sync-header">
        <div class="sync-badge">Syncing</div>
        <button class="btn ghost danger" onclick={() => changeSync({ type: 'STOP_SYNC' })} disabled={loading}>
          Stop
        </button>
      </div>

      <div class="sync-tabs">
        <div class="sync-tab">
          <span class="tab-label">A</span>
          <span class="tab-title" title={active.videoA.title}>{active.videoA.title}</span>
        </div>
        <div class="sync-tab">
          <span class="tab-label">B</span>
          <span class="tab-title" title={active.videoB.title}>{active.videoB.title}</span>
        </div>
      </div>

      <div class="offset-control">
        <div class="offset-readout">
          <span>B is</span>
          <span class="offset-magnitude">{offsetDisplay.magnitude}</span>
          {#if offsetDisplay.direction}
            <span>{offsetDisplay.direction} of A</span>
          {/if}
        </div>
        <div class="field segmented">
          <button
            class="nudge-btn"
            disabled={loading}
            onclick={() => changeSync({ type: 'NUDGE_OFFSET', payload: -active.nudgeStep })}
            title="Shift B earlier by {formatStep(active.nudgeStep)}"
            aria-label="Shift B earlier"
          >
            <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
          </button>
          <select
            class="step-select"
            value={active.nudgeStep}
            onchange={event => changeNudgeStep(event.currentTarget)}
            disabled={loading}
            aria-label="Nudge step"
          >
            {#each NUDGE_STEPS as step}
              <option value={step}>{formatStep(step)}</option>
            {/each}
          </select>
          <button
            class="nudge-btn"
            disabled={loading}
            onclick={() => changeSync({ type: 'NUDGE_OFFSET', payload: active.nudgeStep })}
            title="Shift B later by {formatStep(active.nudgeStep)}"
            aria-label="Shift B later"
          >
            <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>
          </button>
        </div>
      </div>
    </div>
  {:else if showSetup}
    <div class="sync-setup">
      <div class="setup-header">
        <span>Select two tabs to sync</span>
        <span>
          <button class="btn ghost" onclick={loadCandidates} disabled={loading}>Refresh</button>
          <button class="btn ghost" onclick={cancelSetup} disabled={loading}>Cancel</button>
        </span>
      </div>
      <p class="setup-hint">
        Cue each video to the moment you want to pair. A sets the playback speed; B keeps its starting offset.
      </p>

      {#if loading}
        <div class="sync-loading" role="status">{operation === 'start' ? 'Starting sync…' : 'Scanning tabs…'}</div>
      {:else}
        <div class="selection-status">
          <span role="status">{selectedTabs.length} of 2 selected</span>
          {#if selectedTabs.length === 2}
            <button
              class="btn ghost"
              onclick={() => {
                selectedTabs = [selectedTabs[1], selectedTabs[0]];
              }}
            >
              Swap A / B
            </button>
          {/if}
        </div>
        {#if selectedTabs.length === 2 && candidates.length > 2}
          <p class="setup-hint">Deselect a tab to choose a different pair.</p>
        {/if}
        <div class="candidate-list">
          {#each candidates as candidate}
            {const index = $derived(selectedTabs.indexOf(candidate.tabId))}
            <button
              class="candidate"
              aria-pressed={index >= 0}
              disabled={selectedTabs.length === 2 && index < 0}
              onclick={() => toggleTab(candidate.tabId)}
            >
              <span class="selection-marker" aria-hidden="true">{index < 0 ? '+' : index === 0 ? 'A' : 'B'}</span>
              <span class="candidate-icon" aria-hidden="true">
                {#if candidate.favIconUrl && !brokenIcons.includes(candidate.tabId)}
                  <img
                    src={candidate.favIconUrl}
                    alt=""
                    width="16"
                    height="16"
                    referrerpolicy="no-referrer"
                    onerror={() => {
                      brokenIcons = [...brokenIcons, candidate.tabId];
                    }}
                  >
                {:else}
                  {candidate.domain.charAt(0).toUpperCase()}
                {/if}
              </span>
              <div class="candidate-info">
                <span class="candidate-title" title={candidate.title}>
                  {candidate.title}
                </span>
                <span class="candidate-domain">{candidate.domain}</span>
              </div>
              <span class="candidate-videos">
                {candidate.videoCount} {candidate.videoCount === 1 ? 'player' : 'players'}
              </span>
            </button>
          {/each}
        </div>

        <button class="btn primary" disabled={selectedTabs.length !== 2} onclick={startSync}>Start sync</button>
      {/if}
      {#if !mpvFound}
        <details class="mpv-setup">
          <summary>Sync with mpv</summary>
          <ol>
            <li><a href={browser.runtime.getURL('/hare.lua')} download="hare.lua">Download hare.lua</a></li>
            <li>
              Move it to <code>{scriptsFolder}</code>
              <button class="btn ghost" onclick={copyScriptsFolder}>{copied ? 'Copied' : 'Copy'}</button>
              <br>Create the folder if it doesn't exist.
            </li>
            <li>Open a video in mpv. It appears in the list above.</li>
          </ol>
        </details>
      {/if}
    </div>
  {:else}
    <button class="row-btn" onclick={openSetup}>
      <span class="sync-entry">
        Sync mode
        <span class="sync-description">Keep two video tabs playing together</span>
      </span>
      <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>
    </button>
  {/if}
</section>

<style>
  .sync-section {
    border-top: 1px solid var(--color-divider);
  }
  .sync-entry {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }
  .sync-description {
    font-size: 0.75rem;
    font-weight: 400;
    color: var(--color-text-muted);
  }

  .sync-active,
  .sync-setup {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.875rem 1.25rem 1rem;
  }
  .sync-error {
    padding: 0.75rem 1.25rem 0;
    font-size: 0.75rem;
    color: var(--color-danger-text);
  }
  .sync-loading {
    padding: 0.75rem 0;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }

  .sync-header,
  .setup-header,
  .selection-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .sync-badge {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--color-ok);
  }
  .setup-header {
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .selection-status {
    min-height: 2rem;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }
  .setup-hint {
    margin: 0;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }

  .sync-tabs,
  .candidate-list {
    display: flex;
    flex-direction: column;
  }
  .candidate-list {
    max-height: 12.5rem;
    margin-inline: -1.25rem;
    overflow-y: auto;
  }
  .sync-tab {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.375rem 0;
    font-size: 0.8125rem;
  }
  .sync-tab + .sync-tab,
  .candidate + .candidate {
    border-top: 1px solid var(--color-divider);
  }
  .tab-label {
    flex-shrink: 0;
    font: 600 0.75rem var(--font-mono);
    color: var(--color-accent);
  }
  .tab-title,
  .candidate-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .offset-control {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    font-size: 0.75rem;
  }
  .offset-readout {
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    color: var(--color-text-muted);
  }
  .offset-magnitude {
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--color-text);
  }
  .nudge-btn,
  .step-select {
    min-height: 2rem;
    border: 0;
    background: transparent;
  }
  .nudge-btn {
    display: grid;
    place-items: center;
    width: 2.5rem;
    flex-shrink: 0;
    padding: 0;
  }
  .nudge-btn:hover:not(:disabled) {
    background: var(--color-hover);
  }
  .step-select {
    flex: 1;
    padding: 0 0.375rem;
    border-inline: 1px solid var(--color-divider);
    font-size: 0.8125rem;
    text-align: center;
    text-align-last: center;
    cursor: pointer;
  }

  .candidate {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0.5rem 1.25rem;
    border: 0;
    background: transparent;
    font-size: 0.8125rem;
    text-align: start;
  }
  .candidate:hover:not(:disabled) {
    background: var(--color-hover);
  }
  .candidate:focus-visible {
    outline-offset: -2px;
  }
  .selection-marker {
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    flex-shrink: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    font: 600 0.75rem var(--font-mono);
    color: var(--color-text-muted);
  }
  .candidate[aria-pressed="true"] .selection-marker {
    border-color: var(--color-accent-fill);
    background: var(--color-accent-fill);
    color: #fff;
  }
  .candidate-icon {
    display: grid;
    place-items: center;
    width: 1rem;
    height: 1rem;
    flex-shrink: 0;
    overflow: hidden;
    font-size: 0.625rem;
    font-weight: 700;
    color: var(--color-text-muted);
  }
  .candidate-info {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .candidate-title {
    font-weight: 500;
  }
  .candidate-domain,
  .candidate-videos {
    font-size: 0.6875rem;
    color: var(--color-text-muted);
  }
  .candidate-videos {
    flex-shrink: 0;
  }

  .mpv-setup {
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }
  .mpv-setup summary {
    cursor: pointer;
    color: var(--color-text-secondary);
  }
  .mpv-setup ol {
    margin: 0.375rem 0 0;
    padding-left: 1.125rem;
  }
  .mpv-setup a {
    color: var(--color-accent);
  }
  .mpv-setup code {
    color: var(--color-text);
    overflow-wrap: anywhere;
  }
</style>
