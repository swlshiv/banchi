# The page a crash leaves

Mockup: `crash.html` in this folder. Designer kind: informed. It opens from disk with no server.
Source read: `app/src/App.tsx` `RouteBoundary`, `app/src/main.tsx`.

Deep links: `#s=<owner|fulfiller|all>&t=<light|dark|abyssal-bloom|carnival-midway>`, at 1440 or 820.

1. **A crash outside a screen draws the crash page the screens already have**, with the same words, over the whole
   window with no shell. Gain: no blank page, one set of words. Loss: the sidebar goes too. Pick: this. A crash page
   inside the shell cannot be drawn when the shell is what threw.
2. **Both presses load the app again.** "Reload this screen" reloads the window. "Go home" sets `#/` and reloads.
   A reset in place would draw the same sheet and crash again, and a plain link does nothing on Home.
   Inside a screen, "Go home" also clears the boundary's error.
3. **The Fulfiller's screen keeps its own page**, with one press and no way out. "Open it again" reloads.
