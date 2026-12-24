# Phone and desktop apps

Most people do not need these: the web app installs from the browser on phones and computers. Build the native apps for app stores, or to manage school computers centrally.

Each app contains the web app and talks to one server, fixed at build time. Set its address first:

```sh
export VITE_API_URL=https://school.example.org
```

The server accepts these apps without extra settings (`APP_ORIGINS` changes that).

## Android

[ANDROID.md](ANDROID.md) has every step on Windows: opening the project in Android Studio, testing on a phone, and making the APK and AAB. On a Mac or Linux the `npm` commands are the same, with `./gradlew` instead of `gradlew.bat`.

- Android 7 or later, with Android System WebView 111 or later. Older ones see a page saying what to update.
- The **Android** workflow builds the app on Windows as the guide describes, then installs it on Android 16 and Android 7 and uses it there.

## iPhone

Needs a Mac with Xcode 26 or later. This app has not been compiled yet.

```sh
npm run sync -w @elimuvex/mobile            # build the web app and copy it in
npm run open:ios -w @elimuvex/mobile
```

Then run or archive from Xcode. Run `sync` again after every change to the web app. iOS 16.4 or later.

## Both phones

- **Before publishing,** decide on the app identifier, now `com.elimuvex.app`. It can never change once published.
- App stores need your own developer accounts and signing keys. Key files are git-ignored.
- Phones print through the browser: Print buttons open the same page there.
- Invitation links open in the browser, not the app.

## Windows, macOS and Linux

Needs [Rust and the Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). These have not been compiled yet.

```sh
npm run bundle -w @elimuvex/desktop         # installers in apps/desktop/src-tauri/target/release/bundle
npm run dev:desktop -w @elimuvex/desktop    # while developing, with the API running
```

- Commit the `Cargo.lock` made by the first build, so later builds use the same versions.
- Unsigned installers trigger warnings on Windows and macOS. Signing needs a certificate for Windows and an Apple developer account for macOS.
- On Linux the camera may be unavailable in the app. Type the card code instead, or use the browser.

## Building on GitHub

The **Apps** workflow builds all of them for your own server. Set the repository variable `APP_API_URL` to its https address first. The results are test builds, without your signing keys.

## Icons

`apps/web/scripts/icons.ts` draws the mark. Then run `npm run assets -w @elimuvex/mobile` and `npm run icons -w @elimuvex/desktop`.
