# Robo Words: privacy policy

Robo Words is a spelling game for children on the iPad. The people who make it do not collect, receive or share any information about you or your child.

- **No data collected.** The app has no accounts, no sign-in and no analytics, and it contains no advertising, analytics or tracking SDKs.
- **Stored only on the device.** A child's name (as typed by a grown-up), levels, stars and the words they have tried are kept on this iPad. The app sends them nowhere, unless you pair it with your own computer (below). If you back up the iPad, for example with iCloud, the backup may include them and, if paired, the key that connects it to your computer.
- **No network use unless you pair it.** The app makes no connections by itself. It has no ads and no purchases, and it does not link to other websites.
- **Spoken words.** Robo's voice comes from recordings bundled with the app or from the voice built into the iPad. Nothing is sent anywhere to make it.

## Pairing with your own computer (optional, off by default)

If you run the Robo Words server on your own computer, a grown-up can pair the iPad with it on the grown-ups page. Until then the app makes no network connections at all.

- **What is sent.** Each child's profile: name, levels, settings, stars, presents, the words they have tried and when, and what they wrote for words they missed. It goes only to the computer you chose, over an encrypted connection, and is kept there in the game's database. The same information about children on that computer comes to the iPad. Anyone you let open the game on that computer can see the children's profiles there.
- **What is not sent.** No record of taps or screens, and nothing to the makers of the app. The computer keeps the word "iPad" and the times it was paired and last connected. Like any connection, a request also carries the iPad's network address and basic system details; the game does not store these.
- **Tailscale.** The connection normally runs through [Tailscale](https://tailscale.com), a separate service with its own privacy policy, which you install and sign in to yourself. It carries the data encrypted between your own devices.
- **Stopping.** Choose **Unpair** on the grown-ups page. The iPad stops connecting at once. If the computer was off, also run `npm run pair -- list` and `npm run pair -- remove <id>` there. The iPad and the computer each keep the copy they have.

## Deleting data

On the grown-ups page (press and hold the button on the first screen, then answer the grown-ups check), choose **Delete profile** to remove a child and all of their progress. While the iPad is paired, this also deletes the child on the computer, the next time it can be reached. The computer keeps the deleted profile's short ID, which is usually made from the child's name, so that other paired iPads delete their copy too. If the child also played in the browser, that activity log stays on the computer for up to 90 days. Deleting the app removes everything it stored on the iPad; a copy on a paired computer stays until you delete it there.

## Contact

Questions: open an issue at https://github.com/mb-dev/robo-words-spelling-game/issues. Issues are public, so please leave out your child's name.
