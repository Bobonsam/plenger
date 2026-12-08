// Injeksi kode native Plenger (rantai exact alarm, tanpa notif persisten) ke proyek
// android/ hasil `cap add android`. Folder android/ tidak masuk repo, jadi
// script ini jalan di CI sesudah cap add + cap sync, sebelum build.
// Idempotent: jalan dua kali hasil akhirnya sama. Gagal keras (exit 1)
// bila pola file yang diharapkan tidak ditemukan — jangan build APK diam-diam
// tanpa receiver alarmnya.
//
// Pemakaian: node scripts/inject-android.mjs [path-ke-folder-android]
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = resolve(process.argv[2] || join(repoRoot, 'android'));
const javaDir = join(androidDir, 'app/src/main/java/id/bobonsam/plenger');
const manifestPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
const mainActivityPath = join(javaDir, 'MainActivity.java');
const buildGradlePath = join(androidDir, 'app/build.gradle');

function fail(message) {
  console.error('inject-android GAGAL: ' + message);
  process.exit(1);
}

if (!existsSync(manifestPath)) fail('AndroidManifest.xml tidak ditemukan di ' + manifestPath);
if (!existsSync(mainActivityPath)) fail('MainActivity.java tidak ditemukan di ' + mainActivityPath);

/* 1. Salin source Java native (plugin + exact alarm receiver/checker) */
mkdirSync(javaDir, { recursive: true });
for (const file of ['PlengerMonitorPlugin.java', 'PriceAlarmScheduler.java', 'PriceAlarmReceiver.java', 'PriceAlarmChecker.java', 'CoinSummaryReceiver.java', 'BootReceiver.java']) {
  const src = join(repoRoot, 'native', file);
  if (!existsSync(src)) fail('source native tidak ditemukan: ' + src);
  copyFileSync(src, join(javaDir, file));
  console.log('disalin: native/' + file + ' -> android/.../plenger/' + file);
}

/* 2. Daftarkan plugin di MainActivity */
let main = readFileSync(mainActivityPath, 'utf8');
if (!main.includes('PlengerMonitorPlugin')) {
  if (!/public class MainActivity extends BridgeActivity\s*\{/.test(main)) {
    fail('pola "public class MainActivity extends BridgeActivity {" tidak ditemukan');
  }
  if (!main.includes('import android.os.Bundle;')) {
    if (!main.includes('import com.getcapacitor.BridgeActivity;')) {
      fail('import BridgeActivity tidak ditemukan di MainActivity.java');
    }
    main = main.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;'
    );
  }
  main = main.replace(
    /public class MainActivity extends BridgeActivity\s*\{/,
    'public class MainActivity extends BridgeActivity {\n' +
      '    @Override\n' +
      '    public void onCreate(Bundle savedInstanceState) {\n' +
      '        registerPlugin(PlengerMonitorPlugin.class);\n' +
      '        super.onCreate(savedInstanceState);\n' +
      '    }\n'
  );
  writeFileSync(mainActivityPath, main);
  console.log('MainActivity: plugin PlengerMonitor didaftarkan');
} else {
  console.log('MainActivity: plugin sudah terdaftar (idempotent)');
}

/* 3. AndroidManifest: permission + receiver exact alarm.
   Bersihkan sisa foreground service v1.1.0 bila android/ lama dipakai ulang. */
let manifest = readFileSync(manifestPath, 'utf8');
manifest = manifest.replace(/\s*<uses-permission android:name="android\.permission\.FOREGROUND_SERVICE[^"]*" \/>/g, '');
manifest = manifest.replace(/\s*<service[\s\S]*?android:name="\.PriceMonitorService"[\s\S]*?\/>/g, '');
const oldServiceJava = join(javaDir, 'PriceMonitorService.java');
if (existsSync(oldServiceJava)) rmSync(oldServiceJava);
const permissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];
for (const permission of permissions) {
  if (manifest.includes(permission)) {
    console.log('manifest: ' + permission + ' sudah ada (idempotent)');
    continue;
  }
  if (!manifest.includes('</manifest>')) fail('penutup </manifest> tidak ditemukan');
  manifest = manifest.replace(
    '</manifest>',
    '    <uses-permission android:name="' + permission + '" />\n</manifest>'
  );
  console.log('manifest: permission ditambah ' + permission);
}
const receiverBlocks = [
  ['PriceAlarmReceiver',
    '        <receiver\n' +
    '            android:name=".PriceAlarmReceiver"\n' +
    '            android:exported="false" />\n'],
  ['CoinSummaryReceiver',
    '        <receiver\n' +
    '            android:name=".CoinSummaryReceiver"\n' +
    '            android:exported="false" />\n'],
  ['BootReceiver',
    '        <receiver\n' +
    '            android:name=".BootReceiver"\n' +
    '            android:exported="true">\n' +
    '            <intent-filter>\n' +
    '                <action android:name="android.intent.action.BOOT_COMPLETED" />\n' +
    '                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />\n' +
    '            </intent-filter>\n' +
    '        </receiver>\n'],
];
for (const [name, block] of receiverBlocks) {
  if (manifest.includes(name)) {
    console.log('manifest: receiver ' + name + ' sudah ada (idempotent)');
    continue;
  }
  if (!manifest.includes('</application>')) fail('penutup </application> tidak ditemukan');
  manifest = manifest.replace('</application>', block + '    </application>');
  console.log('manifest: receiver ' + name + ' ditambah');
}
writeFileSync(manifestPath, manifest);

/* 4. Versi aplikasi 1.2.4 (versionCode 10) di build.gradle */
if (existsSync(buildGradlePath)) {
  let gradle = readFileSync(buildGradlePath, 'utf8');
  const before = gradle;
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 10');
  gradle = gradle.replace(/versionName\s+"[^"]*"/, 'versionName "1.2.4"');
  if (gradle !== before) {
    writeFileSync(buildGradlePath, gradle);
    console.log('build.gradle: versionCode 10, versionName 1.2.4');
  } else if (gradle.includes('versionName "1.2.4"')) {
    console.log('build.gradle: versi sudah 1.2.4 (idempotent)');
  } else {
    fail('pola versionCode/versionName tidak ditemukan di app/build.gradle');
  }
} else {
  fail('app/build.gradle tidak ditemukan di ' + buildGradlePath);
}

console.log('inject-android selesai.');
