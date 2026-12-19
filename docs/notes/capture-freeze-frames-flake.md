# capture-freeze: "ten distinct frames" fails when run alone

`app/tests/capture-freeze.spec.ts`, the test "10 captures in one sitting fetch no /photo", fails its
`the stub camera gave ten distinct frames` check 3 of 3 times when run alone with `-g` on `30a12f329`.
It passed once beside `dispenser.spec.ts`. Likely the captures outrun the stub canvas. Unconfirmed.
