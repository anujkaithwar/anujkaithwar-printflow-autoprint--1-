<#
.SYNOPSIS
  PrintFlow AutoPrint — Windows Print Agent & Installer (Windows 10 / 11)
.DESCRIPTION
  Installs the PrintFlow silent auto-print agent for a specific shop branch,
  creates a Desktop shortcut, optionally enables Windows startup, and dispatches
  paid print jobs directly to your local USB or Network Windows printers.
#>

param(
  [string]$ServerUrl = "__SERVER_URL__",
  [string]$ShopId = "__SHOP_ID__",
  [string]$ShopName = "__SHOP_NAME__",
  [string]$AgentKey = "__AGENT_KEY__",
  [string]$BwPrinter = "__BW_PRINTER__",
  [string]$ColorPrinter = "__COLOR_PRINTER__"
)

$ErrorActionPreference = "Stop"

Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " PrintFlow AutoPrint — Windows Client Setup" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

if ($ServerUrl -like "__*") {
  $ServerUrl = Read-Host "Enter PrintFlow Server URL (e.g. https://your-app.run.app)"
}
if ($ShopId -like "__*") {
  $ShopId = Read-Host "Enter Shop ID"
}
if ($AgentKey -like "__*") {
  $AgentKey = Read-Host "Enter Shop Agent Key (from Admin Panel -> Clients)"
}
if ($BwPrinter -like "__*") { $BwPrinter = "" }
if ($ColorPrinter -like "__*") { $ColorPrinter = "" }
if ($ShopName -like "__*") { $ShopName = "PrintFlow Shop" }

$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAgent"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

function Get-PrintFlowPrinterPayload {
  $portMap = @{}
  try {
    foreach ($pt in @(Get-PrinterPort -ErrorAction SilentlyContinue)) {
      if ($pt.Name) { $portMap[$pt.Name] = $pt }
    }
  } catch { }

  $list = @(Get-Printer | Select-Object Name, DriverName, PrinterStatus, Default, PortName | ForEach-Object {
    $portName = [string]$_.PortName
    $portObj = if ($portName -and $portMap.ContainsKey($portName)) { $portMap[$portName] } else { $null }
    $hostAddr = if ($portObj -and $portObj.PrinterHostAddress) { [string]$portObj.PrinterHostAddress } else { "" }
    if (-not $hostAddr -and $portName -match '(\d{1,3}(?:\.\d{1,3}){3})') {
      $hostAddr = $Matches[1]
    }
    $conn = "unknown"
    if ($portName -match '^USB\d*|^DOT4|USBPRINT') { $conn = "usb" }
    elseif ($portName -match '^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|^HPWSD|ipp|airprint|wifi|wlan') { $conn = "wifi" }
    elseif ($hostAddr -or $portName -match '^IP_|^TCPIP|^9100|^LPR|Standard TCP') { $conn = "lan" }
    elseif ($portName -match '^BTH|Bluetooth') { $conn = "bluetooth" }
    elseif ($portName -match '^\\\\') { $conn = "shared" }
    elseif ($portName -match 'PORTPROMPT|FILE:|NUL:|SHRFAX|Microsoft\.Office' -or $_.DriverName -match 'PDF|XPS|OneNote|Fax') { $conn = "virtual" }

    @{
      name = $_.Name
      driver = $_.DriverName
      status = [string]$_.PrinterStatus
      isDefault = [bool]$_.Default
      connectionType = $conn
      portName = $portName
      ipAddress = $hostAddr
    }
  })
  return $list
}

# List available Windows printers and sync to server so Admin Panel shows them
Write-Host "`nDetected Windows Printers (USB / Wi-Fi / LAN / Shared):" -ForegroundColor Yellow
$DetectedPrinters = Get-PrintFlowPrinterPayload
$DetectedPrinters | ForEach-Object {
  [PSCustomObject]@{
    Name = $_.name
    Transport = $_.connectionType.ToUpper()
    PortOrIP = if ($_.ipAddress) { $_.ipAddress } else { $_.portName }
    Status = $_.status
  }
} | Format-Table -AutoSize

try {
  $printerPayload = @{ printers = $DetectedPrinters } | ConvertTo-Json -Depth 4
  Invoke-RestMethod -Uri "$($ServerUrl.TrimEnd('/'))/api/agent/printers" -Headers @{ "X-Agent-Key" = $AgentKey } -Method Post -ContentType "application/json" -Body $printerPayload -TimeoutSec 10 | Out-Null
  Write-Host "Synced $($DetectedPrinters.Count) Windows printer(s) to Admin Panel." -ForegroundColor Green
} catch {
  Write-Host "Note: Could not pre-sync printers during setup ($($_.Exception.Message)). Agent will sync automatically when started." -ForegroundColor DarkYellow
}

if ([string]::IsNullOrWhiteSpace($BwPrinter)) {
  $BwPrinter = Read-Host "Enter exact Windows Printer Name for B&W (leave blank for system default)"
}
if ([string]::IsNullOrWhiteSpace($ColorPrinter)) {
  $ColorPrinter = Read-Host "Enter exact Windows Printer Name for Color (leave blank for system default)"
}

$ConfigObj = @{
  serverUrl = $ServerUrl.TrimEnd('/')
  shopId = $ShopId
  shopName = $ShopName
  agentKey = $AgentKey
  bwPrinter = $BwPrinter
  colorPrinter = $ColorPrinter
  pollSeconds = 3
}
$ConfigPath = Join-Path $InstallDir "config.json"
$ConfigObj | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8

$AgentScript = @'
$ErrorActionPreference = "Continue"
$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAgent"
$ConfigPath = Join-Path $InstallDir "config.json"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

$cfg = Get-Content -Path $ConfigPath -Raw | ConvertFrom-Json
$headers = @{ "X-Agent-Key" = $cfg.agentKey }

function Sync-InstalledPrinters {
  try {
    $portMap = @{}
    foreach ($pt in @(Get-PrinterPort -ErrorAction SilentlyContinue)) {
      if ($pt.Name) { $portMap[$pt.Name] = $pt }
    }
    $list = @(Get-Printer | Select-Object Name, DriverName, PrinterStatus, Default, PortName | ForEach-Object {
      $portName = [string]$_.PortName
      $portObj = if ($portName -and $portMap.ContainsKey($portName)) { $portMap[$portName] } else { $null }
      $hostAddr = if ($portObj -and $portObj.PrinterHostAddress) { [string]$portObj.PrinterHostAddress } else { "" }
      if (-not $hostAddr -and $portName -match '(\d{1,3}(?:\.\d{1,3}){3})') { $hostAddr = $Matches[1] }
      $conn = "unknown"
      if ($portName -match '^USB\d*|^DOT4|USBPRINT') { $conn = "usb" }
      elseif ($portName -match '^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|^HPWSD|ipp|airprint|wifi|wlan') { $conn = "wifi" }
      elseif ($hostAddr -or $portName -match '^IP_|^TCPIP|^9100|^LPR|Standard TCP') { $conn = "lan" }
      elseif ($portName -match '^BTH|Bluetooth') { $conn = "bluetooth" }
      elseif ($portName -match '^\\\\') { $conn = "shared" }
      elseif ($portName -match 'PORTPROMPT|FILE:|NUL:|SHRFAX|Microsoft\.Office' -or $_.DriverName -match 'PDF|XPS|OneNote|Fax') { $conn = "virtual" }

      @{
        name = $_.Name
        driver = $_.DriverName
        status = [string]$_.PrinterStatus
        isDefault = [bool]$_.Default
        connectionType = $conn
        portName = $portName
        ipAddress = $hostAddr
      }
    })
    $payload = @{ printers = $list } | ConvertTo-Json -Depth 4
    Invoke-RestMethod -Uri "$($cfg.serverUrl)/api/agent/printers" -Headers $headers -Method Post -ContentType "application/json" -Body $payload -TimeoutSec 10 | Out-Null
  } catch {
    # Non-fatal printer sync error
  }
}

Write-Host "PrintFlow Windows Agent active for [$($cfg.shopName)] ($($cfg.shopId))" -ForegroundColor Green
Write-Host "Polling $($cfg.serverUrl) every $($cfg.pollSeconds)s... Press Ctrl+C to stop."
Sync-InstalledPrinters
$loopCount = 0

while ($true) {
  try {
    $loopCount++
    if ($loopCount % 20 -eq 0) {
      Sync-InstalledPrinters
    }

    $pendingUrl = "$($cfg.serverUrl)/api/agent/pending?shopId=$([uri]::EscapeDataString($cfg.shopId))"
    $resp = Invoke-RestMethod -Uri $pendingUrl -Headers $headers -Method Get -TimeoutSec 15

    foreach ($job in $resp.jobs) {
      Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Dispatching $($job.code): $($job.originalFilename) ($($job.options.colorMode), $($job.options.copies) copies)" -ForegroundColor Cyan
      $safeExt = if ($job.fileExtension) { $job.fileExtension } else { ".pdf" }
      $localFile = Join-Path $TempDir "$($job.id)$safeExt"

      $fileUrl = "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/file"
      Invoke-WebRequest -Uri $fileUrl -Headers $headers -OutFile $localFile -TimeoutSec 60

      $targetPrinter = if ($job.options.colorMode -eq "color") { $cfg.colorPrinter } else { $cfg.bwPrinter }
      $copies = [Math]::Max(1, [int]$job.options.copies)

      for ($c = 1; $c -le $copies; $c++) {
        if (-not [string]::IsNullOrWhiteSpace($targetPrinter)) {
          Start-Process -FilePath $localFile -Verb PrintTo -ArgumentList "`"$targetPrinter`"" -WindowStyle Hidden -Wait
        } else {
          Start-Process -FilePath $localFile -Verb Print -WindowStyle Hidden -Wait
        }
      }

      $doneUrl = "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/status"
      $body = @{ status = "completed" } | ConvertTo-Json
      Invoke-RestMethod -Uri $doneUrl -Headers $headers -Method Post -ContentType "application/json" -Body $body | Out-Null
      Write-Host "  -> Printed & marked completed: $($job.code)" -ForegroundColor Green

      if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
    }
  } catch {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Agent poll warning: $($_.Exception.Message)" -ForegroundColor DarkYellow
  }
  Start-Sleep -Seconds ([Math]::Max(2, [int]$cfg.pollSeconds))
}
'@

$AgentScriptPath = Join-Path $InstallDir "PrintFlow-Agent.ps1"
$AgentScript | Set-Content -Path $AgentScriptPath -Encoding UTF8

# Create Launcher .bat
$LauncherBatPath = Join-Path $InstallDir "Start-PrintFlow-Agent.bat"
"@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$AgentScriptPath`"`r`npause`r`n" | Set-Content -Path $LauncherBatPath -Encoding ASCII

# Create Desktop Shortcuts (Silent Agent + Windows Admin Desktop App)
$DesktopPath = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopPath "PrintFlow Agent ($ShopName).lnk"
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "powershell.exe"
$Shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$AgentScriptPath`""
$Shortcut.WorkingDirectory = $InstallDir
$Shortcut.Save()

$AdminUrl = "$($ServerUrl.TrimEnd('/'))/admin?windows_app=1&shop=$([uri]::EscapeDataString($ShopId))"
$AppBrowser = @(
  "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$AdminShortcutPath = Join-Path $DesktopPath "PrintFlow Admin App ($ShopName).lnk"
$AdminShortcut = $WshShell.CreateShortcut($AdminShortcutPath)
if ($AppBrowser) {
  $AdminShortcut.TargetPath = $AppBrowser
  $AdminShortcut.Arguments = "--app=`"$AdminUrl`""
} else {
  $AdminShortcut.TargetPath = $AdminUrl
}
$AdminShortcut.Save()

$autoStart = Read-Host "`nStart PrintFlow Agent automatically on Windows login? (Y/N)"
if ($autoStart -match "^[Yy]") {
  $RegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
  Set-ItemProperty -Path $RegPath -Name "PrintFlowAgent_$ShopId" -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File `"$AgentScriptPath`""
  Write-Host "Added to Windows Startup." -ForegroundColor Green
}

Write-Host "`nInstallation complete!" -ForegroundColor Green
Write-Host "Installed folder   : $InstallDir"
Write-Host "Agent shortcut     : $ShortcutPath"
Write-Host "Admin App shortcut : $AdminShortcutPath"
$launchNow = Read-Host "Launch PrintFlow Windows Print Agent now? (Y/N)"
if ($launchNow -match "^[Yy]") {
  & $AgentScriptPath
}
