# ELIMUVEX Owner Control Centre — Android App

A standalone Android application for platform owners to manage the ELIMUVEX
platform from a phone or tablet. This is a **separate application** from the
School Application — it has its own application ID, launcher icon, and
branding.

## Project Identity

| Property | Value |
|---|---|
| **Application ID** | `com.elimuvex.owner` |
| **App Name** | ELIMUVEX Owner |
| **Package** | `com.elimuvex.owner` |
| **Min SDK** | 24 (Android 7.0) |
| **Target SDK** | 35 (Android 15) |

## What This App Does

- Loads the **Owner Control Centre PWA** inside a secure WebView
- Owner login with secure token handling (token in sessionStorage, not
  persisted to disk)
- All management features (overview, schools, users, devices, owners,
  monitoring, backups, audit, AI, settings) powered by the backend API
- Network loss detection with automatic reload on reconnect
- No embedded DB credentials, keys, or secrets — all authorization is
  enforced by the backend

## Prerequisites (Windows 11)

1. **Install Android Studio** (latest stable, 2024.2+)
   - Download from https://developer.android.com/studio
   - Install with the default options; the Android SDK will be set up
     automatically
2. **Java 17** — Android Studio bundles a compatible JDK

## Build a Debug APK

### Option A: Android Studio (GUI)

1. Open Android Studio
2. **File → Open** → select the `apps/owner-android` folder
3. Wait for Gradle to sync (it will download dependencies automatically)
4. **Build → Build Bundle(s) / APK(s) → Build APK(s)**
5. When the build completes, click **locate** to find the debug APK

### Option B: Command Line (Gradle Wrapper)

Open a terminal in the `apps/owner-android` directory:

```bash
# Debug APK
.\gradlew.bat assembleDebug

# The APK is at:
#   app\build\outputs\apk\debug\app-debug.apk
```

## Configure the Backend URL

The app loads the Owner Control Centre web app from a configurable URL.
Set it via the `OWNER_WEB_URL` environment variable or the `-PownerWebUrl`
Gradle property:

**Windows (PowerShell):**
```powershell
$env:OWNER_WEB_URL="https://your-server.example.org"
.\gradlew.bat assembleDebug
```

**Windows (CMD):**
```cmd
set OWNER_WEB_URL=https://your-server.example.org
gradlew.bat assembleDebug
```

**Gradle property:**
```bash
.\gradlew.bat assembleDebug -PownerWebUrl=https://your-server.example.org
```

> **Important:** The URL must be **HTTPS** and reachable from the device
> or emulator. For local development on an emulator, you can use the
> host machine's LAN IP (e.g. `http://192.168.1.100:4000`) — but for
> production, always use HTTPS.

## Install the APK

### On an Emulator
- In Android Studio: **Device Manager → Create Virtual Device**
- Install: drag the APK onto the emulator, or use:
  ```bash
  adb install app\build\outputs\apk\debug\app-debug.apk
  ```

### On a Physical Phone
1. Connect the phone via USB and enable **Developer options → USB
   debugging**
2. Install:
   ```bash
   adb install app\build\outputs\apk\debug\app-debug.apk
   ```
3. Or copy the APK to the phone and open it in the file manager to
   install (enable **Install unknown apps** for the file manager app)

## Build a Release APK (Optional)

Release builds require a signing keystore. **Never commit signing
credentials to git.**

1. Generate a keystore:
   ```powershell
   keytool -genkeypair -v -keystore elimuvex-release.keystore `
     -alias elimuvex -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Create `local.properties` in the `apps/owner-android` folder:
   ```properties
   elimuvex.signing.storeFile=path/to/elimuvex-release.keystore
   elimuvex.signing.storePassword=your-store-password
   elimuvex.signing.keyAlias=elimuvex
   elimuvex.signing.keyPassword=your-key-password
   ```
3. Build:
   ```bash
   .\gradlew.bat assembleRelease
   ```
4. The signed release APK is at:
   `app\build\outputs\apk\release\app-release.apk`

## Project Structure

```
apps/owner-android/
├── app/
│   ├── build.gradle              # Module build config + signing
│   ├── proguard-rules.pro
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── java/com/elimuvex/owner/
│       │   └── MainActivity.java  # WebView host + network monitor
│       └── res/
│           ├── drawable/           # Launcher icon vectors
│           ├── layout/             # activity_main.xml
│           ├── mipmap-anydpi-v26/  # Adaptive icons
│           └── values/             # strings, themes
├── build.gradle                   # Root build file
├── gradle.properties
├── gradle/wrapper/                # Gradle wrapper
├── gradlew / gradlew.bat
├── settings.gradle
└── local.properties.example       # Template (not committed)
```

## Security Notes

- **No embedded credentials.** The app contains zero database passwords,
  API keys, or signing secrets.
- **Token handling:** The web app stores tokens in `sessionStorage`
  (in-memory for the session), never in `localStorage` or Android
  SharedPreferences.
- **Authorization:** Every action is authorized by the backend. Installing
  the APK or knowing the URL grants nothing — only a valid platform-owner
  session can access platform endpoints.
- **Network security:** The WebView uses the system HTTPS stack. Cleartext
  HTTP is disabled (`usesCleartextTraffic=false`).
- **MFA:** Platform owners must have MFA enabled on their account (enforced
  by the backend).
