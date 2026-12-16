/**
 * Builds the signed Android APK via the Gradle wrapper.
 *
 * Requires a JDK 21 and the Android SDK (platform 35 + build-tools 35.0.0),
 * with ANDROID_HOME / ANDROID_SDK_ROOT pointing at the SDK. GitHub Actions
 * runs this in `.github/workflows/android-release.yml`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = path.join(root, 'android');
const isWindows = process.platform === 'win32';
const wrapper = isWindows ? 'gradlew.bat' : './gradlew';

const result = spawnSync(wrapper, ['assembleRelease', '--no-daemon'], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: isWindows,
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const apk = path.join(
  androidDir,
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk',
);
if (!existsSync(apk)) {
  console.error(`Gradle finished but ${apk} was not found.`);
  process.exit(1);
}
console.log(`\nAPK ready: ${apk}`);
