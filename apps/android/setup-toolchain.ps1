$ErrorActionPreference = 'Stop'
$toolchain = Join-Path (Split-Path -Parent $PSCommandPath) 'dist/toolchain'
New-Item -ItemType Directory -Force -Path $toolchain | Out-Null
$packages = @(
    @{ Name = 'jdk'; Check = '*/bin/javac.exe'; Url = 'https://download.visualstudio.microsoft.com/download/pr/8655481c-e073-4a0f-9299-24a100f77097/b06c72832c1cb5c16bd85a1fba2c309d/microsoft-jdk-21.0.13.1-windows-x64.zip' },
    @{ Name = 'platform'; Check = '*/android.jar'; Url = 'https://dl.google.com/android/repository/platform-35-ext15_r01.zip' },
    @{ Name = 'buildtools'; Check = '*/aapt2.exe'; Url = 'https://dl.google.com/android/repository/build-tools_r35_windows.zip' }
)
foreach ($package in $packages) {
    $folder = Join-Path $toolchain $package.Name
    if (Test-Path -Path (Join-Path $folder $package.Check)) { continue }
    $archive = Join-Path $toolchain ($package.Name + '.zip')
    Invoke-WebRequest -UseBasicParsing -Uri $package.Url -OutFile $archive -TimeoutSec 120
    Expand-Archive -LiteralPath $archive -DestinationPath $folder -Force
    if (-not (Test-Path -Path (Join-Path $folder $package.Check))) { throw "Android toolchain component missing: $($package.Name)" }
}
