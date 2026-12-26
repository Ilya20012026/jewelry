$ErrorActionPreference = 'Stop'
$version = '1.0.4402.50'
$base = Split-Path -Parent $PSCommandPath
$workspace = Join-Path $base 'dist'
$sdk = Join-Path $workspace "sdk-$version"
$output = Join-Path $workspace 'RusichDesktop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Компилятор .NET Framework 4.8 не найден.' }
New-Item -ItemType Directory -Force -Path $workspace,$output | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'))) {
    $package = Join-Path $workspace "webview2-$version.zip"
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $package
    Expand-Archive -LiteralPath $package -DestinationPath $sdk -Force
}
$sdkLib = Join-Path $sdk 'lib/net462'
$core = Join-Path $sdkLib 'Microsoft.Web.WebView2.Core.dll'
$winForms = Join-Path $sdkLib 'Microsoft.Web.WebView2.WinForms.dll'
$launcher = Join-Path $output 'RusichDesktop.exe'
$icon = Join-Path $base 'rusich.ico'
$png = Join-Path (Split-Path (Split-Path $base -Parent) -Parent) 'icon-192.png'
$pixels = [IO.File]::ReadAllBytes($png)
$stream = [IO.File]::Create($icon)
$writer = [IO.BinaryWriter]::new($stream)
try {
    $writer.Write([UInt16]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]1)
    $writer.Write([byte]192)
    $writer.Write([byte]192)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$pixels.Length)
    $writer.Write([UInt32]22)
    $writer.Write($pixels)
} finally { $writer.Dispose() }
$arguments = @('/nologo','/target:winexe','/platform:x64','/optimize+','/utf8output',
    "/win32icon:$icon", "/out:$launcher", '/reference:System.dll', '/reference:System.Core.dll',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', "/reference:$core",
    "/reference:$winForms", (Join-Path $base 'RusichDesktop.cs'))
& $compiler @arguments
if ($LASTEXITCODE) { throw 'Сборка РУСИЧЪ завершилась с ошибкой.' }
Copy-Item -LiteralPath $core,$winForms,(Join-Path $sdk 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $output -Force
Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE.txt') -Destination (Join-Path $output 'WebView2-LICENSE.txt') -Force
$setup = Join-Path $workspace 'RusichDesktopSetup-x64.exe'
$inputs = Get-ChildItem -LiteralPath $output -File
$resources = @($inputs | ForEach-Object { "/resource:$($_.FullName),$($_.Name)" })
$setupArguments = @('/nologo','/target:winexe','/platform:x64','/optimize+','/utf8output',
    "/win32icon:$icon", "/out:$setup", '/reference:System.dll', '/reference:System.Core.dll',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:Microsoft.CSharp.dll',
    (Join-Path $base 'RusichSetup.cs'))
& $compiler @setupArguments @resources
if ($LASTEXITCODE) { throw 'Сборка установщика РУСИЧЪ завершилась с ошибкой.' }
Compress-Archive -Path (Join-Path $output '*') -DestinationPath (Join-Path $workspace 'RusichDesktop-Windows-x64.zip') -Force
Write-Output $setup
Write-Output (Join-Path $workspace 'RusichDesktop-Windows-x64.zip')
