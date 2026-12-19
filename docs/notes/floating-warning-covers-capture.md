# A floating warning can cover a control, and no check sees it

On `#/capture`, `.capture-section-note` in `app/src/CaptureScreen.css` is absolute over the space below the Section row. That space holds the Capture button. The owner saw the expired-pick sentence cover it.

D118 (a press never moves other content) and D313 (nothing moves unless the person moved it) ban movement and say nothing about covering.

No spec draws the expired state. `app/tests/capture-section.spec.ts` draws the "section is gone" sibling and reads only its text.

Guard to build: show each floating warning and fail when it covers a control.
