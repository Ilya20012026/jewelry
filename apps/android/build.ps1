$ErrorActionPreference = 'Stop'
$base = Split-Path -Parent $PSCommandPath
$root = Split-Path (Split-Path $base -Parent) -Parent
if ($root -match '[^\u0000-\u007f]') {
    $free = [char[]]'ZYXWVUT' | Where-Object { -not (Get-PSDrive -Name $_ -ErrorAction SilentlyContinue) } | Select-Object -First 1
    if (-not $free) { throw 'Android build needs a free temporary drive letter.' }
    $mount = $free.ToString() + ':'
    & subst.exe $mount $root
    if ($LASTEXITCODE) { throw 'Could not map the Android build path.' }
    try { & "$mount/apps/android/build.ps1" | ForEach-Object { $_ -replace "^$mount", $root } }
    finally { & subst.exe $mount /d }
    return
}
$output = Join-Path $base 'dist'
$toolchain = Join-Path $output 'toolchain'
& (Join-Path $base 'setup-toolchain.ps1')
$jdk = (Get-ChildItem (Join-Path $toolchain 'jdk') -Directory | Select-Object -First 1).FullName
$platform = (Get-ChildItem (Join-Path $toolchain 'platform') -Directory | Select-Object -First 1).FullName
$tools = (Get-ChildItem (Join-Path $toolchain 'buildtools') -Directory | Select-Object -First 1).FullName
$classes = Join-Path $output 'classes'
$res = Join-Path $output 'res/drawable'
New-Item -ItemType Directory -Force -Path $classes,$res | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'icon-192.png') -Destination (Join-Path $res 'rusich.png') -Force
$androidApi = Join-Path $platform 'android.jar'
$aapt2 = Join-Path $tools 'aapt2.exe'
$compiledRes = Join-Path $output 'res.zip'
$unsigned = Join-Path $output 'unsigned.apk'
$aligned = Join-Path $output 'aligned.apk'
$apk = Join-Path $output 'Rusich-Android-test.apk'
$env:JAVA_HOME = $jdk
& $aapt2 compile --dir (Join-Path $output 'res') -o $compiledRes
if ($LASTEXITCODE) { throw 'Android resources failed' }
& $aapt2 link -I $androidApi --manifest (Join-Path $base 'AndroidManifest.xml') -o $unsigned $compiledRes
if ($LASTEXITCODE) { throw 'Android manifest failed' }
& (Join-Path $jdk 'bin/javac.exe') --release 8 -encoding UTF-8 -cp $androidApi -d $classes (Join-Path $base 'src/ru/rusich/office/MainActivity.java')
if ($LASTEXITCODE) { throw 'Android compilation failed' }
$classFiles = @(Get-ChildItem -LiteralPath $classes -File -Recurse | ForEach-Object { $_.FullName })
$d8 = Join-Path $tools 'lib/d8.jar'
& (Join-Path $jdk 'bin/java.exe') -cp $d8 com.android.tools.r8.D8 --min-api 26 --lib $androidApi --output $output @classFiles
if ($LASTEXITCODE) { throw 'Android DEX failed' }
& (Join-Path $jdk 'bin/jar.exe') --update --no-manifest --file $unsigned -C $output classes.dex
if ($LASTEXITCODE) { throw 'Android APK packaging failed' }
& (Join-Path $tools 'zipalign.exe') -f 4 $unsigned $aligned
if ($LASTEXITCODE) { throw 'Android APK alignment failed' }

# The pilot uses a stable local test identity. Keep its signer out of the repo.
$signing = Join-Path $env:LOCALAPPDATA 'RusichBuild'
$keystore = Join-Path $signing 'android-pilot.p12'
New-Item -ItemType Directory -Force -Path $signing | Out-Null
if (-not (Test-Path -LiteralPath $keystore)) {
    & (Join-Path $jdk 'bin/keytool.exe') -genkeypair -storetype PKCS12 -keystore $keystore -alias rusich-test -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Rusich Android Test' -storepass android
    if ($LASTEXITCODE) { throw 'Android test signer failed' }
}
$apksigner = Join-Path $tools 'lib/apksigner.jar'
& (Join-Path $jdk 'bin/java.exe') -jar $apksigner sign --ks $keystore --ks-key-alias rusich-test --ks-pass pass:android --out $apk $aligned
if ($LASTEXITCODE) { throw 'Android APK signing failed' }
& (Join-Path $jdk 'bin/java.exe') -jar $apksigner verify --verbose $apk
if ($LASTEXITCODE) { throw 'Android APK verification failed' }
& $aapt2 dump badging $apk | Select-String 'package:|sdkVersion:|targetSdkVersion:|launchable-activity'
Write-Output $apk
