# The Android app, built on Windows

ELIMUVEX for Android is a real Android app made with [Capacitor 8](https://capacitorjs.com). The screens are the web app, packed inside. Sign-in storage, camera, files, sharing and the back button are Android's own. It talks to the same server as the web app, so accounts, schools and records are the same.

**The folder to open in Android Studio is `apps\mobile\android`**, not the main folder. Do step 2 first, or it will not build.

## 1. What you need

| | |
| --- | --- |
| Android Studio | 2025.1.3 (Narwhal 3) or later |
| Android SDK 36 | In Android Studio: **More Actions > SDK Manager** (or **Settings > Languages & Frameworks > Android SDK**). Tick **Android 16 (API 36)**. Under **SDK Tools**, tick **Android SDK Build-Tools**, **Android SDK Platform-Tools** and **Google USB Driver** |
| Node.js | The LTS version from [nodejs.org](https://nodejs.org) (22 or later) |
| Git | From [git-scm.com](https://git-scm.com/download/win) |
| Disk space | Keep at least 10 GB free |

You do not need to install Java, Gradle or PostgreSQL. Android Studio includes Java. The first build downloads Gradle 9.1 and a second Java, version 21, which one plugin needs.

Use **Command Prompt**, not PowerShell, which blocks `npm` on many computers.

## 2. Prepare the project

Use a short folder outside OneDrive. Long paths and OneDrive both break Android builds.

```bat
cd C:\
git clone https://github.com/christianhawidev-ctrl/elimuvex.git
cd C:\elimuvex
npm install
```

Start ELIMUVEX on this computer, with two made-up schools to test with:

```bat
npm run setup
npm run db:demo
npm run build
npm start
```

Leave that window open. If Windows asks about the firewall, choose **Cancel**: the phone connects through the cable. Check that http://localhost:4000 opens in your browser.

In a **second** Command Prompt, prepare the Android app:

```bat
cd C:\elimuvex
npm run android:local
```

After restarting the computer, run `npm run db:start` and `npm start` again. Do not repeat `npm run db:demo`.

## 3. Open it in Android Studio

1. **File > Open**, choose `C:\elimuvex\apps\mobile\android`, then **Trust Project**. Or run `npm run android:open`.
2. Wait for the sync at the bottom to finish. The first one downloads a lot and can take 10 minutes or more.
3. If it offers to upgrade the **Android Gradle Plugin**, choose **Don't ask again for this project**. Capacitor 8 is made for the current version.

## 4. Connect your phone

1. On the phone, open **Settings > About phone** and tap **Build number** seven times. On Samsung it is under **Software information**. On Xiaomi, tap **MIUI version** or **OS version** instead.
2. Open **Developer options** (usually under **Settings > System**) and turn on **USB debugging**. On Xiaomi, also turn on **Install via USB**. On Samsung, turn off **Auto Blocker** under **Security and privacy** if USB debugging is greyed out.
3. Connect the cable. On the phone, tap **Allow** when it asks about USB debugging.
4. The phone's name appears in the device list at the top of Android Studio.

The phone needs Android 7 or later. No phone at hand? **Tools > Device Manager** makes a virtual one.

## 5. Run and test

Press the green **Run** button. **ELIMUVEX Test** opens on the phone, and Android Studio joins it to the server on your computer. After unplugging the cable, press **Run** again or use `npm run android:phone`.

Everyone's password is `correct horse battery staple`.

| Try this | As | What should happen |
| --- | --- | --- |
| Sign in | `daniel@baobab.example` | Two schools, the same as at http://localhost:4000 |
| Attendance: unplug the cable, change a mark, save | `daniel@baobab.example` | "1 change waiting to be sent". Reconnect, run `npm run android:phone`, and within a minute it is in the web app too |
| Close the app fully and open it | anyone | Still signed in |
| Gate and ID cards > Scan cards > Start camera | `grace@baobab.example` | Android asks for the camera, then a live picture |
| Scan a card: open **Gate and ID cards > ID cards** at http://localhost:4000 on the computer, and point the phone at a code on the screen | `grace@baobab.example` | The student's name appears under **Last card** |
| Settings > Your data > Download | `grace@baobab.example` | Android's share sheet |
| Back button | anyone | Goes back a page; on the first page it leaves the app |

To see errors, use **Logcat** in Android Studio, or open `chrome://inspect` in Chrome on the computer while the test app is open.

### Offline-first synchronization

The app works without a connection and merges its changes when it reconnects. Each device registers itself with the server once (under the hood, at `/sync/devices`), then keeps a local copy of every syncable record. When the connection returns, it pushes its offline edits and pulls whatever other devices changed, merging by record and revision.

- Edits made offline are saved locally and queued; a small **sync** badge shows what is waiting to go out.
- If two devices change the same record while apart, the change is **held as a conflict** rather than silently overwritten. An administrator resolves it under **School settings > Synchronisation > Conflicts**.
- A device can be **revoked** from that same panel if it is lost or no longer used; a revoked device can no longer push or pull.

The same checks run by themselves with `npm run test:phone -w @elimuvex/mobile`, with `adb` on your PATH. This clears the test app and changes demo attendance.

## 6. Debug APK

This is for testing. It is signed with a throwaway key and **only works with your computer**, through the cable.

In Android Studio: **Build > Generate App Bundles or APKs > Generate APKs**. Or in Command Prompt:

```bat
cd C:\elimuvex\apps\mobile\android
set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
gradlew.bat assembleDebug
```

If Android Studio is installed somewhere else, change that path. The file is `apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk`.

For a test app that works anywhere, run `npm run android:server` with your address first (see below).

## 7. Release APK and AAB

A release needs ELIMUVEX running on a public **https** address. [DEPLOYMENT.md](DEPLOYMENT.md) covers that. A release build refuses any other address, because the address is fixed inside the app.

**Once: make your signing key.** Keep it outside the project.

```bat
mkdir C:\keys
"C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v -keystore C:\keys\elimuvex.jks -alias elimuvex -keyalg RSA -keysize 4096 -validity 10000
```

Then create `C:\elimuvex\apps\mobile\android\keystore.properties`. Use forward slashes:

```properties
storeFile=C:/keys/elimuvex.jks
storePassword=your password
keyAlias=elimuvex
keyPassword=your password
```

> **Back up the key and password somewhere safe.** If you lose them, phones that installed your APK can never be updated. Git ignores both files. Never send them to anyone.

**For every release:**

1. In `apps\mobile\android\app\build.gradle`, raise `versionCode` by one and change `versionName`.
2. Build, with your own address:

```bat
cd C:\elimuvex
npm run android:server https://school.example.org
cd apps\mobile\android
set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
gradlew.bat assembleRelease bundleRelease
```

| File, under `apps\mobile\android\app\build\outputs` | For |
| --- | --- |
| `apk\release\app-release.apk` | Installing directly on phones |
| `bundle\release\app-release.aab` | Google Play. It cannot be installed directly |

If the file is called `app-release-unsigned.apk`, `keystore.properties` was not found, and phones will refuse it.

To install the APK over the cable: `"%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" install -r app\build\outputs\apk\release\app-release.apk`. It sits beside the test app.

**Before the first upload to Google Play,** decide on the app identifier, now `com.elimuvex.app`. It can never change afterwards.

Run `npm run android:local` to go back to testing with your computer.

## After changing the web app

The app holds a copy of the web app. Run `npm run android:local` or `npm run android:server` again, then **Run**.

## If something goes wrong

| Message | What to do |
| --- | --- |
| This project is not prepared yet | Run `npm install` and `npm run android:local`, then **File > Sync Project with Gradle Files** |
| `npm.ps1 cannot be loaded` | Use Command Prompt instead of PowerShell |
| `JAVA_HOME is not set` | Run the `set "JAVA_HOME=..."` line above in the same window |
| `Unsupported class file major version` | In **Settings > Build, Execution, Deployment > Build Tools > Gradle**, set **Gradle JDK** to the one inside Android Studio (`jbr`) |
| `SDK location not found` | Open the project in Android Studio once |
| Failed to find target `android-36` | Install Android 16 (API 36) in the SDK Manager |
| Filename too long | Move the project to a short path such as `C:\elimuvex` |
| Phone not in the list | Try another cable (some only charge). Set the phone's USB mode to **File transfer**. Install your phone maker's USB driver |
| ELIMUVEX could not be reached at http://127.0.0.1:4000 | Check that `npm start` is running, then `npm run android:phone` |
| A page says to update Android System WebView | Update it in Google Play. Version 111 or later is needed |

## What the app contains

- **Permissions:** internet, and the camera, asked for when someone first opens the scanner. Nothing else: no location, contacts, microphone or storage.
- **Plugins:** App (back button), Filesystem and Share (downloads), Secure Storage (keeps the sign-in encrypted with Android's keystore).
- **Privacy:** phone backups and transfers leave the app's data out. Release builds only use https and cannot be inspected from a computer.
- **Not in the app:** push notifications, and printing, which opens the same page in the phone's browser.
- **Icons** come from `apps/web/scripts/icons.ts`, copied in by `npm run assets -w @elimuvex/mobile`.
