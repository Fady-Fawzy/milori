# Builds everything there is to download into the folder out: the application, the ZIP, and the installer when Inno Setup 6 is there.
# Needs the .NET 10 SDK (https://dotnet.microsoft.com/download). Run it from anywhere: .\build.ps1
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot; $out = Join-Path $here 'out'; $app = Join-Path $out 'app'
$version = ([xml](Get-Content (Join-Path $here 'app\Milori.csproj'))).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
dotnet publish (Join-Path $here 'app\Milori.csproj') -c Release -r win-x64 --self-contained -o $app -v q --nologo
if ($LASTEXITCODE) { throw 'The application could not be built' }
# Nobody needs to know in which folder it was built
foreach ($f in 'Milori.dll', 'Milori.pdb', 'Milori.exe') {
  $text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes((Join-Path $app $f)))
  if ($text.Contains($here) -or $text.Contains($here.Replace('\', '\\'))) { throw "$f names the folder it was built in" }
}
$zip = Join-Path $out "Milori.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $app '*') -DestinationPath $zip
$made = @($zip)
$maker = "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($maker) {
  & $maker /Q "/DVersion=$version" (Join-Path $here 'setup\Milori.iss')
  if ($LASTEXITCODE) { throw 'The installer could not be made' }
  $made += Join-Path $out 'Milori-Setup.exe'
} else { Write-Host 'Inno Setup 6 is not installed, so there is no Milori-Setup.exe. The ZIP is complete without it.' }
$made | ForEach-Object { "$((Get-FileHash $_ -Algorithm SHA256).Hash.ToLower())  $(Split-Path $_ -Leaf)" } | Set-Content (Join-Path $out 'SHA256SUMS.txt') -Encoding ascii
Write-Host "Milori $version is in $out"
