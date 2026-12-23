import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  installAvailable: boolean;
  installed: boolean;
  waiting: ServiceWorker | null;
  updateAvailable: boolean;
}

let state: PwaState = { installAvailable: false, installed: false, waiting: null, updateAvailable: false };
let deferredPrompt: InstallPromptEvent | null = null;
let initialized = false;
let reloadOnControllerChange = false;
const listeners = new Set<() => void>();

function emit(): void { for (const listener of listeners) listener(); }
function update(patch: Partial<PwaState>): void { state = { ...state, ...patch }; emit(); }

export function subscribePwa(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPwaState(): PwaState { return state; }
export function usePwaState(): PwaState { return useSyncExternalStore(subscribePwa, getPwaState, getPwaState); }

function watchRegistration(registration: ServiceWorkerRegistration): void {
  if (registration.waiting) update({ waiting: registration.waiting, updateAvailable: true });
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) update({ waiting: worker, updateAvailable: true });
    });
  });
}

export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  state = { ...state, installed: Boolean(standalone) };
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    update({ installAvailable: true });
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    update({ installAvailable: false, installed: true });
  });
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadOnControllerChange) window.location.reload();
    });
    window.addEventListener('load', () => {
      const workerUrl = new URL('sw.js', document.baseURI).toString();
      navigator.serviceWorker.register(workerUrl).then(watchRegistration).catch(() => { /* offline support is optional */ });
    });
  }
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const prompt = deferredPrompt;
  deferredPrompt = null;
  await prompt.prompt();
  const choice = await prompt.userChoice;
  update({ installAvailable: false });
  return choice.outcome === 'accepted';
}

export function applyPwaUpdate(): void {
  if (!state.waiting) return;
  reloadOnControllerChange = true;
  state.waiting.postMessage({ type: 'SKIP_WAITING' });
}
