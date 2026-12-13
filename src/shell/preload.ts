import type { FeatureManifest } from '../features/features'

const START_AFTER_MS = 5000

const whenIdle = (): Promise<void> => new Promise(resolve => {
  // Older macOS web views have no requestIdleCallback.
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2000 })
  else globalThis.setTimeout(resolve, 50)
})

/** Loads each section's code in the background, one at a time while the app is idle, a few seconds
 *  after start-up, so a section opens without a loading screen the first time. Only the code: no
 *  page is mounted, so nothing runs or polls until it's opened. Returns a function that stops. */
export function preloadPages(features: FeatureManifest[], startAfterMs = START_AFTER_MS): () => void {
  let stopped = false
  const timer = window.setTimeout(async () => {
    for (const { preload } of features) {
      if (stopped) return
      if (!preload) continue
      await whenIdle()
      if (stopped) return
      // A section that fails to load here loads (and reports its error) when it's opened.
      await preload().catch(() => undefined)
    }
  }, startAfterMs)
  return () => { stopped = true; window.clearTimeout(timer) }
}
