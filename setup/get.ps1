# irm https://raw.githubusercontent.com/Fady-Fawzy/milori/main/setup/get.ps1 | iex
# Downloads the newest installer, checks that it is whole, and runs it.
& {
  $ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $from = if ($env:MILORI_FROM) { $env:MILORI_FROM } else { 'https://github.com/Fady-Fawzy/milori/releases/latest/download' }
  $folder = Join-Path ([IO.Path]::GetTempPath()) ('milori-' + [Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $folder | Out-Null
  try {
    $setup = Join-Path $folder 'Milori-Setup.exe'; $sums = Join-Path $folder 'SHA256SUMS.txt'
    Write-Host 'Downloading Milori...'
    Invoke-WebRequest "$from/SHA256SUMS.txt" -OutFile $sums -UseBasicParsing
    Invoke-WebRequest "$from/Milori-Setup.exe" -OutFile $setup -UseBasicParsing
    $line = Get-Content $sums | Where-Object { $_ -match '\sMilori-Setup\.exe$' } | Select-Object -First 1
    if (-not $line -or $line.Split(' ')[0] -ne (Get-FileHash $setup -Algorithm SHA256).Hash) { throw 'The download is not complete. Nothing was installed. Please try again.' }
    Write-Host 'Installing...'
    $run = Start-Process $setup -ArgumentList (@('/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/TASKS=desktop') + @($env:MILORI_SETUP -split ' ' | Where-Object { $_ })) -Wait -PassThru
    if ($run.ExitCode) { throw "The installer stopped with $($run.ExitCode). If Milori is open, close it and try again." }
    Write-Host 'Milori is installed. You find it in the Start menu and on the desktop.'
  } finally { Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue }
}
