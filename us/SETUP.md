# Two of Us: setup

About 10 minutes, once. Your two phones need a mailbox to pass notes through when you're
apart. This uses a free Google Firebase database that you own. Everything is encrypted on
your phones first, so the database only ever holds scrambled data.

1. **Create a project.** Go to https://console.firebase.google.com, choose to create a
   project, give it any name, and turn Google Analytics off. Stay on the free Spark plan.
2. **Create the database.** Open Firestore Database, choose Create database, pick a location
   near you, and start in **production mode**.
3. **Add the rules.** In Firestore Database, open the Rules tab, replace everything there with
   the contents of `firestore.rules`, and press Publish.
4. **Connect the app.** In Project settings, under Your apps, add a Web app (the `</>` icon).
   Skip Hosting. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `config.js`.
   These four values are not passwords and are safe in a public repository.
5. **Publish** the folder on any HTTPS site, such as GitHub Pages.

## On your phones

- **Android (Chrome):** open the link and tap *Install on this phone*.
- **iPhone (Safari):** open the link, tap Share, then *Add to Home Screen*. Set it up from the
  Home Screen icon, not in Safari, because the iPhone keeps the two separate.

One of you taps *Start ours* and sends the invite. The other joins with that code.

## Good to know

- The pairing code is the only key. Anyone who has it can read everything, and nobody can
  recover your notes without it. Never put it in this repository.
- The free plan stores 1 GB, which is roughly 2,000 pictures or more.
- There are no push notifications. A dot marks anything new when you open the app.
