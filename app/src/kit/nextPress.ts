/** Runs `run` once, at the next key or pointer press anywhere, heard on the way down. It takes nothing from the
 *  press. It lives in the kit because a `keydown` listener on the window is the kit's alone, and it imports nothing,
 *  so that `server.ts` can reach it through `useLeaveWarning.ts`. */
export function onNextPress(run: () => void): void {
  const once = () => {
    window.removeEventListener('keydown', once, true)
    window.removeEventListener('pointerdown', once, true)
    run()
  }
  window.addEventListener('keydown', once, true)
  window.addEventListener('pointerdown', once, true)
}
