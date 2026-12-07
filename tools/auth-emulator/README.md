# Sign-up / isolation emulator suite (synthetic data, demo- projects ONLY)

```
cd tools/auth-emulator
firebase emulators:exec --config firebase.json --only firestore,auth --project demo-auth "node run.cjs demo-auth"
```
Runs `src/auth/auth.emulator.js`: the real sign-up, verification, reset and sign-in journeys through `src/auth/authFlows.js`
against the Auth emulator (action codes are read from the emulator; no email is sent), and the repository's
`firestore.rules` at rollout stages 0, 1 and 2 (owner literal and rollout lines replaced in memory, never in the file).
Refuses any project not starting with `demo-` and any non-local emulator host. Never point it at a real project.
