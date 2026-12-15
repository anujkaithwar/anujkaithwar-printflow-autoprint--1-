<#
.SYNOPSIS
  PrintFlow AutoPrint - Full Admin PC Software Installer & Offline+Online Runtime (Windows 10/11)
.DESCRIPTION
  Zero-dependency Windows Desktop Application (Windows Forms + System Tray + Silent Auto-Print Engine
  + Local Offline/Online Admin Portal Server on http://127.0.0.1:4310 + Two-Way Cloud Sync
  + Main Admin Guided Edge/Chrome CDP Form Automation Assistant).
  Installs into %LOCALAPPDATA%\PrintFlowAdminPC, syncs only ready & actively connected USB/Wi-Fi/LAN printers,
  creates Desktop shortcuts, enables Windows Startup, and launches the live Admin PC Software window.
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

Write-Host "===================================================================" -ForegroundColor Cyan
Write-Host "  PrintFlow Admin PC Software (Online + Offline) - Windows 10/11" -ForegroundColor Cyan
Write-Host "===================================================================" -ForegroundColor Cyan

function Normalize-PrintFlowUrl([string]$raw) {
  $u = ([string]$raw).Trim()
  if (-not $u) { return "" }
  if ($u -notmatch '^https?://') { $u = "https://$u" }
  $u = $u.TrimEnd('/')
  $u = $u -replace '/admin/?$', ''
  return $u.TrimEnd('/')
}

if ($ServerUrl -like "__*") { $ServerUrl = Read-Host "Enter PrintFlow Website URL (e.g. https://autoprint.upgradenetwork.in)" }
if ($ServerUrl -match '\.run\.app|ais-dev-|ais-pre-') {
  Write-Host ""
  Write-Host "[NOTICE] Embedded Server URL points to Google AI Studio Preview:" -ForegroundColor Yellow
  Write-Host "         $ServerUrl" -ForegroundColor Yellow
  $overrideUrl = Read-Host "Enter your live website URL (e.g. https://autoprint.upgradenetwork.in) or press Enter to keep"
  if (-not [string]::IsNullOrWhiteSpace($overrideUrl)) {
    $ServerUrl = $overrideUrl
  }
}
$ServerUrl = Normalize-PrintFlowUrl $ServerUrl
if ($ShopId -like "__*") { $ShopId = Read-Host "Enter Shop ID" }
if ($AgentKey -like "__*") { $AgentKey = Read-Host "Enter Shop Agent Key" }
if ($BwPrinter -like "__*") { $BwPrinter = "" }
if ($ColorPrinter -like "__*") { $ColorPrinter = "" }
if ($ShopName -like "__*") { $ShopName = "PrintFlow Shop" }

$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAdminPC"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
$WebDistDir = Join-Path $InstallDir "web-dist"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

$ConfigObj = @{
  serverUrl = $ServerUrl
  shopId = $ShopId
  shopName = $ShopName
  agentKey = $AgentKey
  bwPrinter = $BwPrinter
  colorPrinter = $ColorPrinter
  pollSeconds = 3
  localPort = 4310
  cdpPort = 9222
  autoPrintEnabled = $true
  soundAlerts = $true
}
$ConfigPath = Join-Path $InstallDir "config.json"
[System.IO.File]::WriteAllText($ConfigPath, ($ConfigObj | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))

# Stop any older running PrintFlow Admin PC App instance holding port 4310 before updating files
try {
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:4310/api/local/shutdown" -Method Post -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null
    Start-Sleep -Milliseconds 900
  } catch { }
  try {
    Get-Process -Name "PrintFlowAdmin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  } catch { }
  $oldProcs = @()
  try {
    $oldProcs = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction SilentlyContinue | Where-Object {
      $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -match 'PrintFlow-Admin-PC-App\.ps1|PrintFlow-Windows-Agent\.ps1')
    })
  } catch {
    try {
      $oldProcs = @(Get-WmiObject Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -match 'PrintFlow-Admin-PC-App\.ps1|PrintFlow-Windows-Agent\.ps1')
      })
    } catch { }
  }
  foreach ($op in @($oldProcs)) {
    Stop-Process -Id $op.ProcessId -Force -ErrorAction SilentlyContinue
  }
  try {
    $portListeners = @(Get-NetTCPConnection -LocalPort 4310 -State Listen -ErrorAction SilentlyContinue)
    foreach ($pl in $portListeners) {
      if ($pl.OwningProcess -and $pl.OwningProcess -ne $PID) {
        Stop-Process -Id $pl.OwningProcess -Force -ErrorAction SilentlyContinue
      }
    }
  } catch { }
  for ($w = 0; $w -lt 8; $w++) {
    try {
      $null = Invoke-RestMethod -Uri "http://127.0.0.1:4310/api/local/health" -TimeoutSec 1 -ErrorAction Stop
      Start-Sleep -Milliseconds 400
    } catch { break }
  }
} catch { }

# Download Full Offline Web Bundle + Initial Data Snapshot so Admin Portal runs offline immediately
try {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor 3072 -bor 12288
  } catch {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
  }
  [Net.ServicePointManager]::Expect100Continue = $false
  $bundleZip = Join-Path $InstallDir "web-dist.zip"
  $hdrs = @{ "X-Agent-Key" = $AgentKey }
  Write-Host "Downloading Offline Admin Web Bundle from $ServerUrl..." -ForegroundColor Cyan
  $bundleResp = Invoke-WebRequest -Uri "$ServerUrl/api/agent/offline-bundle?agentKey=$([uri]::EscapeDataString($AgentKey))" -Headers $hdrs -OutFile $bundleZip -PassThru -TimeoutSec 45
  $isZipFile = $false
  if ((Test-Path $bundleZip) -and ((Get-Item $bundleZip).Length -gt 2048)) {
    try {
      $fsHdr = [System.IO.File]::OpenRead($bundleZip)
      $b0 = $fsHdr.ReadByte(); $b1 = $fsHdr.ReadByte()
      $fsHdr.Close()
      if ($b0 -eq 0x50 -and $b1 -eq 0x4B) { $isZipFile = $true }
    } catch { $isZipFile = $false }
  }
  if ($isZipFile) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    if (Test-Path $WebDistDir) { Remove-Item $WebDistDir -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force -Path $WebDistDir | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($bundleZip, $WebDistDir)
    try {
      $hdrVer = ""
      if ($bundleResp -and $bundleResp.Headers["X-Web-Bundle-Version"]) {
        $hdrVer = ([string]$bundleResp.Headers["X-Web-Bundle-Version"]).Trim()
      }
      if ($hdrVer) {
        $hdrVer | Set-Content -Path (Join-Path $InstallDir "web-dist-version.txt") -Encoding UTF8 -NoNewline
      }
    } catch { }
    Write-Host "Offline Admin Web Portal extracted to: $WebDistDir" -ForegroundColor Green
  } else {
    if (Test-Path $bundleZip) { Remove-Item $bundleZip -Force -ErrorAction SilentlyContinue }
    Write-Host "Note: Offline Web Bundle not built yet on server; will sync automatically." -ForegroundColor DarkYellow
  }
} catch {
  if (Test-Path $bundleZip) { Remove-Item $bundleZip -Force -ErrorAction SilentlyContinue }
  Write-Host "Note: Offline Web Bundle fetch skipped ($($_.Exception.Message)); will retry automatically when online." -ForegroundColor DarkYellow
}

try {
  $hdrs = @{ "X-Agent-Key" = $AgentKey }
  $snapJson = Invoke-WebRequest -Uri "$ServerUrl/api/agent/offline-snapshot?shopId=$([uri]::EscapeDataString($ShopId))" -Headers $hdrs -TimeoutSec 20 -UseBasicParsing
  if ($snapJson -and $snapJson.Content) {
    $snapJson.Content | Set-Content -Path (Join-Path $InstallDir "offline-snapshot.json") -Encoding UTF8
    Write-Host "Initial Offline Sync Snapshot cached locally." -ForegroundColor Green
  }
} catch {
  Write-Host "Note: Snapshot cache deferred until live server connection." -ForegroundColor DarkYellow
}

$SharedHelperScript = @'
function Initialize-PrintFlowTls {
  try {
    $proto = [Net.SecurityProtocolType]::Tls12
    try { $proto = $proto -bor [Net.SecurityProtocolType]3072 } catch { }
    try { $proto = $proto -bor [Net.SecurityProtocolType]12288 } catch { }
    [Net.ServicePointManager]::SecurityProtocol = $proto
  } catch {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
  }
  try { [Net.ServicePointManager]::Expect100Continue = $false } catch { }
}
Initialize-PrintFlowTls

function Invoke-PrintFlowApi {
  param(
    [string]$BaseServer,
    [string]$ApiPath,
    $Headers,
    [string]$Method = "Get",
    $Body = $null,
    [string]$ContentType = "application/json; charset=utf-8",
    [int]$TimeoutSec = 12
  )
  Initialize-PrintFlowTls
  $cleanBase = ([string]$BaseServer).Trim().TrimEnd('/')
  $normPath = if ($ApiPath.StartsWith('/')) { $ApiPath } else { "/$ApiPath" }
  $sep = if ($normPath.Contains('?')) { '&' } else { '?' }
  $agentKeyVal = ""
  if ($Headers -and $Headers["X-Agent-Key"]) { $agentKeyVal = [string]$Headers["X-Agent-Key"] }
  $keyQs = if ($agentKeyVal) { "${sep}agentKey=$([uri]::EscapeDataString($agentKeyVal))" } else { "" }
  $primaryUri = "$cleanBase$normPath$keyQs"

  $routeOnly = $normPath
  $extraQs = ""
  $qPos = $normPath.IndexOf('?')
  if ($qPos -ge 0) {
    $routeOnly = $normPath.Substring(0, $qPos)
    $extraQs = $normPath.Substring($qPos + 1)
  }
  $fallbackUri = "$cleanBase/api/index.php?_route=$([uri]::EscapeDataString($routeOnly))"
  if ($extraQs) { $fallbackUri += "&$extraQs" }
  if ($agentKeyVal) { $fallbackUri += "&agentKey=$([uri]::EscapeDataString($agentKeyVal))" }

  $callOnce = {
    param([string]$u)
    $wrParams = @{
      Uri = $u
      Headers = $Headers
      Method = $Method
      TimeoutSec = $TimeoutSec
      UseBasicParsing = $true
    }
    if ($null -ne $Body -and $Method -ne "Get") {
      $wrParams["ContentType"] = $ContentType
      $wrParams["Body"] = $Body
    }
    $r = Invoke-WebRequest @wrParams
    $txt = [string]$r.Content
    if ($txt.TrimStart().StartsWith('<')) {
      throw "Server returned HTML instead of JSON API response for $u"
    }
    if ([string]::IsNullOrWhiteSpace($txt)) { return $null }
    return ($txt | ConvertFrom-Json)
  }

  try {
    return (& $callOnce $primaryUri)
  } catch {
    $firstErr = $_
    try {
      return (& $callOnce $fallbackUri)
    } catch {
      throw $firstErr
    }
  }
}

function Get-PrintFlowPrinterPayload {
  $portMap = @{}
  try {
    foreach ($pt in @(Get-PrinterPort -ErrorAction SilentlyContinue)) {
      if ($pt.Name) { $portMap[$pt.Name] = $pt }
    }
  } catch { }

  $cimMap = @{}
  try {
    foreach ($cp in @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue)) {
      if ($cp.Name) { $cimMap[$cp.Name] = $cp }
    }
  } catch { }

  return @(Get-Printer -ErrorAction SilentlyContinue | Select-Object Name, DriverName, PrinterStatus, Default, PortName | ForEach-Object {
    $portName = [string]$_.PortName
    $portObj = if ($portName -and $portMap.ContainsKey($portName)) { $portMap[$portName] } else { $null }
    $cimObj = if ($_.Name -and $cimMap.ContainsKey($_.Name)) { $cimMap[$_.Name] } else { $null }
    $hostAddr = if ($portObj -and $portObj.PrinterHostAddress) { [string]$portObj.PrinterHostAddress } else { "" }
    if (-not $hostAddr -and $portName -match '(\d{1,3}(?:\.\d{1,3}){3})') { $hostAddr = $Matches[1] }

    $conn = "unknown"
    if ($portName -match 'PORTPROMPT|FILE:|NUL:|SHRFAX|Microsoft\.Office' -or $_.DriverName -match 'PDF|XPS|OneNote|Fax|Document Writer') { $conn = "virtual" } elseif ($portName -match '^USB\d*|^DOT4|USBPRINT') { $conn = "usb" } elseif ($portName -match '^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|^HPWSD|ipp|airprint|wifi|wlan') { $conn = "wifi" } elseif ($hostAddr -or $portName -match '^IP_|^TCPIP|^9100|^LPR|Standard TCP') { $conn = "lan" } elseif ($portName -match '^BTH|Bluetooth') { $conn = "bluetooth" } elseif ($portName -match '^\\\\') { $conn = "shared" }

    $workOffline = if ($cimObj -and $null -ne $cimObj.WorkOffline) { [bool]$cimObj.WorkOffline } else { $false }
    $statusStr = [string]$_.PrinterStatus
    $statusBlocked = ($statusStr -match 'Offline|Error|Paused|NotAvailable|PaperOut|PaperJam|Stopped|DoorOpen')

    $netOnline = $true
    if (($conn -eq "lan" -or $conn -eq "wifi") -and $hostAddr) {
      try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $ar = $tcp.BeginConnect($hostAddr, 9100, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne(260, $false)) {
          $tcp.EndConnect($ar); $netOnline = $true
        } else {
          $tcp.Close()
          $tcp631 = New-Object System.Net.Sockets.TcpClient
          $ar631 = $tcp631.BeginConnect($hostAddr, 631, $null, $null)
          if ($ar631.AsyncWaitHandle.WaitOne(260, $false)) { $tcp631.EndConnect($ar631); $netOnline = $true } else { $netOnline = $false }
          $tcp631.Close()
        }
        if ($tcp.Connected) { $tcp.Close() }
      } catch { $netOnline = (-not $workOffline) }
    }

    $isOnline = (-not $workOffline) -and (-not $statusBlocked) -and $netOnline -and ($conn -ne "virtual")
    $isReady = $isOnline -and ($conn -ne "virtual")
    @{
      name = $_.Name
      driver = $_.DriverName
      status = if ($workOffline) { "Offline (WorkOffline)" } else { $statusStr }
      isDefault = [bool]$_.Default
      connectionType = $conn
      portName = $portName
      ipAddress = $hostAddr
      workOffline = $workOffline
      isOnline = $isOnline
      isReady = $isReady
    }
  })
}

function Get-PrintFlowInstalledBrowsers([string]$customExePath = "") {
  $candidates = @(
    @{ id = "edge"; name = "Microsoft Edge"; engine = "edge"; cdp = $true; exes = @(
      "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
      "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
    ) },
    @{ id = "chrome"; name = "Google Chrome"; engine = "chrome"; cdp = $true; exes = @(
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
      "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    ) },
    @{ id = "brave"; name = "Brave Browser"; engine = "brave"; cdp = $true; exes = @(
      "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
      "${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe",
      "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application\brave.exe"
    ) },
    @{ id = "vivaldi"; name = "Vivaldi"; engine = "vivaldi"; cdp = $true; exes = @(
      "$env:LOCALAPPDATA\Vivaldi\Application\vivaldi.exe",
      "$env:ProgramFiles\Vivaldi\Application\vivaldi.exe",
      "${env:ProgramFiles(x86)}\Vivaldi\Application\vivaldi.exe"
    ) },
    @{ id = "opera"; name = "Opera / Opera GX"; engine = "opera"; cdp = $true; exes = @(
      "$env:LOCALAPPDATA\Programs\Opera\opera.exe",
      "$env:LOCALAPPDATA\Programs\Opera GX\opera.exe",
      "$env:ProgramFiles\Opera\opera.exe",
      "${env:ProgramFiles(x86)}\Opera\opera.exe"
    ) },
    @{ id = "chromium"; name = "Chromium"; engine = "chromium"; cdp = $true; exes = @(
      "$env:LOCALAPPDATA\Chromium\Application\chrome.exe",
      "$env:ProgramFiles\Chromium\Application\chrome.exe"
    ) },
    @{ id = "firefox"; name = "Mozilla Firefox"; engine = "firefox"; cdp = $false; exes = @(
      "$env:ProgramFiles\Mozilla Firefox\firefox.exe",
      "${env:ProgramFiles(x86)}\Mozilla Firefox\firefox.exe",
      "$env:LOCALAPPDATA\Mozilla Firefox\firefox.exe"
    ) }
  )

  # Also probe Windows App Paths registry keys for any non-standard install directories
  $regRoots = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths"
  )
  $appExeMap = @{
    "msedge.exe" = "edge"; "chrome.exe" = "chrome"; "brave.exe" = "brave";
    "vivaldi.exe" = "vivaldi"; "opera.exe" = "opera"; "firefox.exe" = "firefox"
  }
  foreach ($rk in $regRoots) {
    foreach ($exeName in $appExeMap.Keys) {
      try {
        $prop = Get-ItemProperty -Path (Join-Path $rk $exeName) -ErrorAction SilentlyContinue
        $regPath = if ($prop -and $prop.'(default)') { [string]$prop.'(default)' } else { "" }
        $regPath = $regPath.Trim('"').Trim()
        if ($regPath -and (Test-Path -LiteralPath $regPath -PathType Leaf)) {
          $cid = $appExeMap[$exeName]
          foreach ($c in $candidates) {
            if ($c.id -eq $cid -and ($c.exes -notcontains $regPath)) {
              $c.exes = @($regPath) + @($c.exes)
            }
          }
        }
      } catch { }
    }
  }

  $found = @()
  $seenPaths = @{}
  foreach ($c in $candidates) {
    $hitPath = $null
    foreach ($p in $c.exes) {
      if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) {
        $hitPath = $p
        break
      }
    }
    if (-not $hitPath) { continue }
    $norm = $hitPath.ToLower()
    if ($seenPaths.ContainsKey($norm)) { continue }
    $seenPaths[$norm] = $true
    $ver = ""
    try { $ver = [string](Get-Item -LiteralPath $hitPath -ErrorAction SilentlyContinue).VersionInfo.ProductVersion } catch { }
    $found += @{
      id = $c.id
      name = $c.name
      engine = $c.engine
      executablePath = $hitPath
      version = if ($ver) { $ver.Trim() } else { "" }
      cdpSupported = [bool]$c.cdp
      isDefault = ($found.Count -eq 0 -and $c.cdp)
      source = "system"
    }
  }

  if ($customExePath -and $customExePath.Trim() -match '\.exe$' -and (Test-Path -LiteralPath $customExePath.Trim() -PathType Leaf)) {
    $cp = $customExePath.Trim()
    if (-not $seenPaths.ContainsKey($cp.ToLower())) {
      $found += @{
        id = "custom"
        name = ("Custom: " + [IO.Path]::GetFileNameWithoutExtension($cp))
        engine = "custom"
        executablePath = $cp
        version = ""
        cdpSupported = ($cp -notmatch 'firefox\.exe$')
        isDefault = $false
        source = "custom"
      }
    }
  }
  return $found
}

function Apply-PrinterPropertiesForJob([string]$printerName, [string]$printerProfile, [string]$paperSize = "A4") {
  if ([string]::IsNullOrWhiteSpace($printerName)) { return $null }
  try {
    $lps = New-Object System.Printing.LocalPrintServer
    $pq = $lps.GetPrintQueue($printerName)
    if (-not $pq) { return $null }
    $ptUser = if ($pq.UserPrintTicket) { $pq.UserPrintTicket } else { $pq.DefaultPrintTicket }
    if (-not $ptUser) { return $null }

    $prevMedia = $ptUser.PageMediaType
    $prevQual = $ptUser.OutputQuality
    $prevColor = $ptUser.OutputColor
    $prevSize = $ptUser.PageMediaSize

    $applyTicket = {
      param($ticket)
      if (-not $ticket) { return }
      if ($printerProfile -eq "high_photo_glossy") {
        try { $ticket.PageMediaType = [System.Printing.PageMediaType]::PhotographicGlossy } catch {
          try { $ticket.PageMediaType = [System.Printing.PageMediaType]::Photographic } catch { }
        }
        try { $ticket.OutputQuality = [System.Printing.OutputQuality]::Photographic } catch {
          try { $ticket.OutputQuality = [System.Printing.OutputQuality]::High } catch { }
        }
        try { $ticket.OutputColor = [System.Printing.OutputColor]::Color } catch { }
        if ($paperSize -eq "Photo_4x6") {
          try { $ticket.PageMediaSize = New-Object System.Printing.PageMediaSize([System.Printing.PageMediaSizeName]::NorthAmerica4x6) } catch { }
        }
      } elseif ($printerProfile -eq "standard_color") {
        try { $ticket.PageMediaType = [System.Printing.PageMediaType]::Plain } catch { }
        try { $ticket.OutputQuality = [System.Printing.OutputQuality]::Normal } catch { }
        try { $ticket.OutputColor = [System.Printing.OutputColor]::Color } catch { }
      } else {
        try { $ticket.PageMediaType = [System.Printing.PageMediaType]::Plain } catch { }
        try { $ticket.OutputQuality = [System.Printing.OutputQuality]::Normal } catch { }
        try { $ticket.OutputColor = [System.Printing.OutputColor]::Monochrome } catch { }
      }
    }

    & $applyTicket $ptUser
    try { $pq.UserPrintTicket = $ptUser } catch { }
    if ($pq.DefaultPrintTicket) {
      try {
        $ptDef = $pq.DefaultPrintTicket
        & $applyTicket $ptDef
        $pq.DefaultPrintTicket = $ptDef
      } catch { }
    }
    try { $pq.Commit() } catch { }

    return @{
      PrinterName = $printerName
      Profile = $printerProfile
      WasGlossy = ($printerProfile -eq "high_photo_glossy")
      PrevMediaType = $prevMedia
      PrevQuality = $prevQual
      PrevColor = $prevColor
      PrevSize = $prevSize
    }
  } catch {
    return $null
  }
}

function Restore-PrinterPropertiesAfterJob($prevState) {
  if (-not $prevState -or [string]::IsNullOrWhiteSpace([string]$prevState.PrinterName)) { return }
  try {
    # Brief pause so Windows spooler finishes latching DEVMODE before queue reset
    if ($prevState.WasGlossy) { Start-Sleep -Milliseconds 700 }
    $lps = New-Object System.Printing.LocalPrintServer
    $pq = $lps.GetPrintQueue([string]$prevState.PrinterName)
    if (-not $pq) { return }

    $targetMedia = if ($prevState.WasGlossy -or -not $prevState.PrevMediaType -or $prevState.PrevMediaType -eq [System.Printing.PageMediaType]::PhotographicGlossy -or $prevState.PrevMediaType -eq [System.Printing.PageMediaType]::Photographic) {
      [System.Printing.PageMediaType]::Plain
    } else {
      $prevState.PrevMediaType
    }
    $targetQual = if ($prevState.WasGlossy -or -not $prevState.PrevQuality -or $prevState.PrevQuality -eq [System.Printing.OutputQuality]::Photographic) {
      [System.Printing.OutputQuality]::Normal
    } else {
      $prevState.PrevQuality
    }

    $restoreTicket = {
      param($ticket)
      if (-not $ticket) { return }
      try { $ticket.PageMediaType = $targetMedia } catch { }
      try { $ticket.OutputQuality = $targetQual } catch { }
      if ($prevState.PrevColor) {
        try { $ticket.OutputColor = $prevState.PrevColor } catch { }
      }
      if ($prevState.PrevSize) {
        try { $ticket.PageMediaSize = $prevState.PrevSize } catch { }
      }
    }

    $ptUser = if ($pq.UserPrintTicket) { $pq.UserPrintTicket } else { $pq.DefaultPrintTicket }
    if ($ptUser) {
      & $restoreTicket $ptUser
      try { $pq.UserPrintTicket = $ptUser } catch { }
    }
    if ($pq.DefaultPrintTicket) {
      try {
        $ptDef = $pq.DefaultPrintTicket
        & $restoreTicket $ptDef
        $pq.DefaultPrintTicket = $ptDef
      } catch { }
    }
    try { $pq.Commit() } catch { }
  } catch { }
}

function New-IppAttr([byte]$tag, [string]$name, [byte[]]$valBytes) {
  $nb = [System.Text.Encoding]::UTF8.GetBytes($name)
  $nLen = [BitConverter]::GetBytes([uint16]$nb.Length); [Array]::Reverse($nLen)
  $vLen = [BitConverter]::GetBytes([uint16]$valBytes.Length); [Array]::Reverse($vLen)
  $ms = New-Object System.IO.MemoryStream
  $ms.WriteByte($tag); $ms.Write($nLen, 0, 2); $ms.Write($nb, 0, $nb.Length)
  $ms.Write($vLen, 0, 2); $ms.Write($valBytes, 0, $valBytes.Length)
  return $ms.ToArray()
}

function Build-IppPayload([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes, [bool]$includeExtended, [string]$pcName) {
  $ippUri = ($httpUrl -replace '^https://','ipps://' -replace '^http://','ipp://')
  $ms = New-Object System.IO.MemoryStream
  $hdr = [byte[]]@(0x02, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01)
  $ms.Write($hdr, 0, $hdr.Length); $ms.WriteByte(0x01)
  foreach ($pair in @(
    @(0x47, "attributes-charset", "utf-8"),
    @(0x48, "attributes-natural-language", "en"),
    @(0x45, "printer-uri", $ippUri),
    @(0x42, "requesting-user-name", "PrintFlow-$pcName"),
    @(0x42, "job-name", $jobName.Substring(0, [Math]::Min(64, $jobName.Length))),
    @(0x49, "document-format", $docFmt)
  )) {
    $b = New-IppAttr ([byte]$pair[0]) ([string]$pair[1]) ([System.Text.Encoding]::UTF8.GetBytes([string]$pair[2]))
    $ms.Write($b, 0, $b.Length)
  }
  $ms.WriteByte(0x02)
  $cBytes = [BitConverter]::GetBytes([int32][Math]::Max(1, $copies)); [Array]::Reverse($cBytes)
  $bCopies = New-IppAttr 0x21 "copies" $cBytes; $ms.Write($bCopies, 0, $bCopies.Length)
  $sidesStr = if ($duplex) { "two-sided-long-edge" } else { "one-sided" }
  $bSides = New-IppAttr 0x44 "sides" ([System.Text.Encoding]::UTF8.GetBytes($sidesStr)); $ms.Write($bSides, 0, $bSides.Length)
  if ($includeExtended) {
    $cmStr = if ($printerProfile -eq "standard_bw") { "monochrome" } else { "color" }
    $bColor = New-IppAttr 0x44 "print-color-mode" ([System.Text.Encoding]::UTF8.GetBytes($cmStr)); $ms.Write($bColor, 0, $bColor.Length)
    $pqInt = if ($printerProfile -eq "high_photo_glossy") { 5 } else { 4 }
    $pqBytes = [BitConverter]::GetBytes([int32]$pqInt); [Array]::Reverse($pqBytes)
    $bQual = New-IppAttr 0x23 "print-quality" $pqBytes; $ms.Write($bQual, 0, $bQual.Length)
    $mediaStr = if ($printerProfile -eq "high_photo_glossy") { "photographic-glossy" } else { "stationery" }
    $bMedia = New-IppAttr 0x44 "media-type" ([System.Text.Encoding]::UTF8.GetBytes($mediaStr)); $ms.Write($bMedia, 0, $bMedia.Length)
  }
  $ms.WriteByte(0x03); $ms.Write($fileBytes, 0, $fileBytes.Length)
  return $ms.ToArray()
}

function Send-Ipp([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes, [string]$pcName) {
  try {
    $payload = Build-IppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $true $pcName
    $resp = Invoke-WebRequest -Uri $httpUrl -Method Post -ContentType "application/ipp" -Body $payload -TimeoutSec 15 -UseBasicParsing
    if ($resp.StatusCode -lt 200 -or $resp.StatusCode -ge 300) { throw "IPP HTTP $($resp.StatusCode)" }
  } catch {
    $payload2 = Build-IppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $false $pcName
    $resp2 = Invoke-WebRequest -Uri $httpUrl -Method Post -ContentType "application/ipp" -Body $payload2 -TimeoutSec 15 -UseBasicParsing
    if ($resp2.StatusCode -lt 200 -or $resp2.StatusCode -ge 300) { throw "IPP HTTP $($resp2.StatusCode)" }
  }
}

function Send-Tcp9100([string]$targetHost, [int]$port, [byte[]]$fileBytes, [int]$copies) {
  for ($c = 1; $c -le [Math]::Max(1, $copies); $c++) {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect($targetHost, $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(3500, $false)) { $client.Close(); throw "Timeout connecting to TCP $targetHost`:$port" }
    $client.EndConnect($iar)
    $stream = $client.GetStream(); $stream.Write($fileBytes, 0, $fileBytes.Length); $stream.Flush()
    $stream.Close(); $client.Close()
  }
}

function Send-ImagePrint([string]$filePath, [string]$printerName, [int]$copies, [bool]$landscape, [string]$printerProfile, [string]$paperSize) {
  $img = [System.Drawing.Image]::FromFile($filePath)
  try {
    $pd = New-Object System.Drawing.Printing.PrintDocument
    if (-not [string]::IsNullOrWhiteSpace($printerName)) { $pd.PrinterSettings.PrinterName = $printerName }
    $pd.PrinterSettings.Copies = [int16][Math]::Max(1, [Math]::Min(100, $copies))
    $pd.DefaultPageSettings.Color = ($printerProfile -ne "standard_bw")
    try {
      $resList = @($pd.PrinterSettings.PrinterResolutions)
      if ($printerProfile -eq "high_photo_glossy") {
        $hi = $resList | Where-Object { $_.Kind -eq [System.Drawing.Printing.PrinterResolutionKind]::High } | Select-Object -First 1
        if (-not $hi) { $hi = $resList | Sort-Object X -Descending | Select-Object -First 1 }
        if ($hi) { $pd.DefaultPageSettings.PrinterResolution = $hi }
      } else {
        $med = $resList | Where-Object { $_.Kind -eq [System.Drawing.Printing.PrinterResolutionKind]::Medium } | Select-Object -First 1
        if ($med) { $pd.DefaultPageSettings.PrinterResolution = $med }
      }
      if ($paperSize) {
        $pattern = switch ($paperSize) {
          "A3" { "A3" }
          "Photo_4x6" { "4x6|4 x 6|10x15|Postcard" }
          default { "A4" }
        }
        $psMatch = @($pd.PrinterSettings.PaperSizes) | Where-Object { $_.PaperName -match $pattern } | Select-Object -First 1
        if ($psMatch) { $pd.DefaultPageSettings.PaperSize = $psMatch }
      }
    } catch { }
    if ($landscape -or ($img.Width -gt $img.Height)) { $pd.DefaultPageSettings.Landscape = $true }
    $pd.add_PrintPage({
      param($sender, $ev)
      $bounds = $ev.MarginBounds
      $ratio = [Math]::Min($bounds.Width / $img.Width, $bounds.Height / $img.Height)
      $w = [int]($img.Width * $ratio); $h = [int]($img.Height * $ratio)
      $x = [int]($bounds.X + (($bounds.Width - $w) / 2)); $y = [int]($bounds.Y + (($bounds.Height - $h) / 2))
      $ev.Graphics.DrawImage($img, $x, $y, $w, $h)
      $ev.HasMorePages = $false
    })
    $pd.Print()
  } finally { $img.Dispose() }
}

function Find-PdfExe {
  foreach ($p in @(
    "$env:LOCALAPPDATA\SumatraPDF\SumatraPDF.exe",
    "$env:ProgramFiles\SumatraPDF\SumatraPDF.exe",
    "${env:ProgramFiles(x86)}\SumatraPDF\SumatraPDF.exe",
    "$env:ProgramFiles\Adobe\Acrobat DC\Acrobat\Acrobat.exe",
    "${env:ProgramFiles(x86)}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
    "$env:ProgramFiles\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
    "${env:ProgramFiles(x86)}\Foxit Software\Foxit PDF Reader\FoxitPDFReader.exe",
    "$env:ProgramFiles\Foxit Software\Foxit PDF Reader\FoxitPDFReader.exe"
  )) { if ($p -and (Test-Path $p)) { return $p } }
  return $null
}

function Resolve-JobPrinterProfile($job) {
  $raw = if ($job.printerProfile) { ([string]$job.printerProfile).Trim() } else { "" }
  if ($raw -in @("standard_bw", "standard_color", "high_photo_glossy")) { return $raw }
  $cm = if ($job.options -and $job.options.colorMode) { [string]$job.options.colorMode } else { "bw" }
  if ($cm -ne "color") { return "standard_bw" }
  $pt = if ($job.options -and $job.options.paperType) { [string]$job.options.paperType } else { "normal" }
  $ps = if ($job.options -and $job.options.paperSize) { [string]$job.options.paperSize } else { "A4" }
  $isPhoto = [bool]$job.isPhotoSheet -or ($pt -eq "glossy") -or ($ps -eq "Photo_4x6")
  if ($isPhoto) { return "high_photo_glossy" }
  return "standard_color"
}

function Print-JobFileLocal($job, [string]$localFile, [string]$targetPrinter, [bool]$isSliced = $false, [string]$pcName = $env:COMPUTERNAME) {
  $ext = if ($job.fileExtension) { [string]$job.fileExtension.ToLower() } else { [IO.Path]::GetExtension($localFile).ToLower() }
  $copies = if ($job.options -and $job.options.copies) { [Math]::Max(1, [int]$job.options.copies) } else { 1 }
  $duplex = ($job.options -and $job.options.sides -eq "double")
  $netEp = [string]$job.networkEndpoint
  $printerProfile = Resolve-JobPrinterProfile $job
  $paperSize = if ($job.options -and $job.options.paperSize) { [string]$job.options.paperSize } else { "A4" }
  $profileTag = "[$printerProfile]"

  if (-not [string]::IsNullOrWhiteSpace($netEp) -and ($ext -in @(".pdf", ".jpg", ".jpeg", ".png", ".txt", ".csv"))) {
    $bytes = [System.IO.File]::ReadAllBytes($localFile)
    if ($netEp -match '^socket://([^/:]+)(?::(\d+))?') {
      $h = $Matches[1]; $pt = if ($Matches[2]) { [int]$Matches[2] } else { 9100 }
      Send-Tcp9100 $h $pt $bytes $copies
      return "Printed via Shop PC -> RAW TCP ($h`:$pt) $profileTag"
    }
    if ($netEp -match '^(https?|ipps?)://') {
      $httpUrl = ($netEp -replace '^ipps://','https://' -replace '^ipp://','http://')
      $fmt = switch ($ext) { ".pdf"{"application/pdf"} ".jpg"{"image/jpeg"} ".jpeg"{"image/jpeg"} ".png"{"image/png"} default{"text/plain"} }
      Send-Ipp $httpUrl "$($job.code) $($job.originalFilename)" $fmt $copies $duplex $printerProfile $bytes $pcName
      return "Printed via Shop PC -> IPP ($httpUrl) $profileTag"
    }
  }

  $resolved = $targetPrinter
  if ([string]::IsNullOrWhiteSpace($resolved) -or -not (Get-Printer -Name $resolved -ErrorAction SilentlyContinue)) {
    $def = Get-Printer | Where-Object { $_.Default -eq $true -and $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
    if (-not $def) { $def = Get-Printer | Where-Object { $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1 }
    if ($def) { $resolved = [string]$def.Name }
  }

  $prevPrinterState = Apply-PrinterPropertiesForJob $resolved $printerProfile $paperSize
  $glossyNote = if ($printerProfile -eq "high_photo_glossy") { " [Photo Glossy -> Normal Restored]" } else { "" }
  try {
    if ($ext -in @(".jpg", ".jpeg", ".png", ".bmp", ".gif")) {
      Send-ImagePrint $localFile $resolved $copies ($job.options -and $job.options.orientation -eq "landscape") $printerProfile $paperSize
      return "Printed image ($resolved) $profileTag$glossyNote"
    }
    if ($ext -in @(".txt", ".csv")) {
      $txt = Get-Content -Path $localFile -Raw
      for ($c = 1; $c -le $copies; $c++) {
        if ($resolved) { $txt | Out-Printer -Name $resolved } else { $txt | Out-Printer }
      }
      return "Printed text ($resolved) $profileTag$glossyNote"
    }
    if ($ext -eq ".pdf") {
      $exe = Find-PdfExe
      if ($exe) {
        if ($exe -like "*SumatraPDF*") {
          $rawRange = if ($job.options -and $job.options.pageRange) { ([string]$job.options.pageRange).Trim() } else { "all" }
          $cleanRange = ($rawRange -replace '\s+', '')
          $settingsParts = @()
          if (-not $isSliced -and -not [string]::IsNullOrWhiteSpace($cleanRange) -and $cleanRange.ToLower() -ne "all" -and ($cleanRange -match '^[0-9,\-]+$')) {
            $settingsParts += $cleanRange
          }
          $settingsParts += $(if ($printerProfile -eq "standard_bw") { "monochrome" } else { "color" })
          $settingsStr = ($settingsParts -join ",")
          $rangeFlag = if ($settingsStr) { "-print-settings `"$settingsStr`" " } else { "" }
          $arg = if ($resolved) { "-print-to `"$resolved`" $rangeFlag-silent `"$localFile`"" } else { "-print-to-default $rangeFlag-silent `"$localFile`"" }
          for ($c = 1; $c -le $copies; $c++) {
            $proc = Start-Process -FilePath $exe -ArgumentList $arg -WindowStyle Hidden -Wait -PassThru
            if ($proc.ExitCode -ne 0) { throw "SumatraPDF exit code $($proc.ExitCode)" }
          }
          return "Printed PDF via SumatraPDF ($resolved) $profileTag$glossyNote"
        } else {
          for ($c = 1; $c -le $copies; $c++) {
            Start-Process -FilePath $exe -ArgumentList "/n /t `"$localFile`" `"$resolved`"" -WindowStyle Hidden -Wait
          }
          return "Printed PDF via Reader ($resolved) $profileTag$glossyNote"
        }
      }
      if ($resolved) {
        $pObj = Get-Printer -Name $resolved -ErrorAction SilentlyContinue
        if ($pObj -and $pObj.PortName) {
          $pt = Get-PrinterPort -Name $pObj.PortName -ErrorAction SilentlyContinue
          $lanIp = if ($pt -and $pt.PrinterHostAddress) { [string]$pt.PrinterHostAddress } elseif ($pObj.PortName -match '(\d{1,3}(?:\.\d{1,3}){3})') { $Matches[1] } else { "" }
          if ($lanIp) {
            $bytes = [System.IO.File]::ReadAllBytes($localFile)
            try {
              Send-Ipp "http://$lanIp`:631/ipp/print" "$($job.code)" "application/pdf" $copies $duplex $printerProfile $bytes $pcName
              return "Printed PDF direct IPP ($lanIp) $profileTag$glossyNote"
            } catch {
              Send-Tcp9100 $lanIp 9100 $bytes $copies
              return "Printed PDF direct TCP 9100 ($lanIp) $profileTag$glossyNote"
            }
          }
        }
      }
    }

    $psi = New-Object System.Diagnostics.ProcessStartInfo $localFile
    $hasPrintTo = $psi.Verbs -contains "PrintTo" -or $psi.Verbs -contains "printto"
    $hasPrint = $psi.Verbs -contains "Print" -or $psi.Verbs -contains "print"
    if (-not $hasPrintTo -and -not $hasPrint) {
      throw "No silent print handler for $ext (install SumatraPDF or configure Network IP)"
    }
    for ($c = 1; $c -le $copies; $c++) {
      if ($hasPrintTo -and $resolved) {
        Start-Process -FilePath $localFile -Verb PrintTo -ArgumentList "`"$resolved`"" -WindowStyle Hidden -Wait
      } else {
        Start-Process -FilePath $localFile -Verb Print -WindowStyle Hidden -Wait
      }
    }
    return "Printed via Windows Spooler ($resolved) $profileTag$glossyNote"
  } finally {
    Restore-PrinterPropertiesAfterJob $prevPrinterState
  }
}
'@
$HelperScriptPath = Join-Path $InstallDir "PrintFlow-Helpers.ps1"
[System.IO.File]::WriteAllText($HelperScriptPath, $SharedHelperScript, (New-Object System.Text.UTF8Encoding($true)))

$AppScript = @'
$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.Windows.Forms.Application]::EnableVisualStyles()
try {
  $proto = [Net.SecurityProtocolType]::Tls12
  try { $proto = $proto -bor [Net.SecurityProtocolType]3072 } catch { }
  try { $proto = $proto -bor [Net.SecurityProtocolType]12288 } catch { }
  [Net.ServicePointManager]::SecurityProtocol = $proto
} catch {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
}
try { [Net.ServicePointManager]::Expect100Continue = $false } catch { }

$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAdminPC"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$BootLogPath = Join-Path $InstallDir "app-boot.log"
$StartupErrPath = Join-Path $InstallDir "startup-error.log"
function Write-BootTrace([string]$msg) {
  try {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg`r`n"
    [System.IO.File]::AppendAllText($BootLogPath, $line, (New-Object System.Text.UTF8Encoding($false)))
  } catch { }
}
try {
  if (Test-Path $BootLogPath) {
    if ((Get-Item $BootLogPath).Length -gt 65536) { Remove-Item $BootLogPath -Force -ErrorAction SilentlyContinue }
  }
  if (Test-Path $StartupErrPath) { Remove-Item $StartupErrPath -Force -ErrorAction SilentlyContinue }
} catch { }
Write-BootTrace "App starting (PID=$PID, PS=$($PSVersionTable.PSVersion))"

$psHttp = $null
$psWorker = $null
$rsHttp = $null
$rs = $null
$tray = $null
$uiTimer = $null

try {
$ConfigPath = Join-Path $InstallDir "config.json"
$HelperScriptPath = Join-Path $InstallDir "PrintFlow-Helpers.ps1"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
$WebDistDir = Join-Path $InstallDir "web-dist"
$SnapshotPath = Join-Path $InstallDir "offline-snapshot.json"
$OutboxPath = Join-Path $InstallDir "offline-outbox.json"
$AutomationTempDir = Join-Path $env:TEMP "PrintFlowAutomation"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
New-Item -ItemType Directory -Force -Path $WebDistDir | Out-Null
New-Item -ItemType Directory -Force -Path $AutomationTempDir | Out-Null

if (-not (Test-Path $ConfigPath)) {
  [System.Windows.Forms.MessageBox]::Show("PrintFlow configuration file not found at $ConfigPath. Please re-run PrintFlow Admin PC installer.", "PrintFlow Admin PC Software", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null
  exit 1
}

$cfg = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$pcName = $env:COMPUTERNAME
$localPort = if ($cfg.localPort) { [int]$cfg.localPort } else { 4310 }
$cdpPort = if ($cfg.cdpPort) { [int]$cfg.cdpPort } else { 9222 }
$localBaseUrl = "http://127.0.0.1:$localPort"
Write-BootTrace "Config loaded (Shop=$($cfg.shopId), Port=$localPort)"

# If another instance of PrintFlow Admin PC Runtime is already healthy on this port, bring its UI window forward or open Admin Portal and exit cleanly
try {
  $already = Invoke-RestMethod -Uri "$localBaseUrl/api/local/health" -TimeoutSec 1 -ErrorAction Stop
  if ($already -and $already.ok) {
    Write-BootTrace "Existing healthy instance detected on $localBaseUrl - sending show-ui signal"
    $shownOk = $false
    try {
      $showResp = Invoke-RestMethod -Uri "$localBaseUrl/api/local/show-ui" -Method Post -TimeoutSec 2 -ErrorAction Stop
      if ($showResp -and $showResp.ok) { $shownOk = $true }
    } catch { }
    if (-not $shownOk) {
      $adminUrl = "$localBaseUrl/admin?windows_app=1&shop=$([uri]::EscapeDataString([string]$cfg.shopId))"
      $browser = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
      if ($browser) { Start-Process -FilePath $browser -ArgumentList "--app=`"$adminUrl`"" } else { Start-Process $adminUrl }
    }
    exit 0
  }
} catch { }

$shared = [hashtable]::Synchronized(@{
  Running = $true
  ShowUiRequested = $false
  AutoPrint = if ($null -ne $cfg.autoPrintEnabled) { [bool]$cfg.autoPrintEnabled } else { $true }
  SoundAlerts = if ($null -ne $cfg.soundAlerts) { [bool]$cfg.soundAlerts } else { $true }
  Connected = $false
  ServerUrl = [string]$cfg.serverUrl
  ShopId = [string]$cfg.shopId
  ShopName = [string]$cfg.shopName
  AgentKey = [string]$cfg.agentKey
  BrowserId = if ($cfg.automationBrowserId) { [string]$cfg.automationBrowserId } else { "auto" }
  BrowserExePath = if ($cfg.automationBrowserPath) { [string]$cfg.automationBrowserPath } else { "" }
  LocalUrl = $localBaseUrl
  LocalHttpUp = $false
  LastSync = "Connecting..."
  PrinterCount = 0
  ReadyPrinterCount = 0
  JobsPrinted = 0
  OutboxCount = 0
  LastError = ""
  SyncNow = $true
  SyncOutboxNow = $false
  Logs = (New-Object 'System.Collections.Concurrent.ConcurrentQueue[psobject]')
  JobEvents = (New-Object 'System.Collections.Concurrent.ConcurrentQueue[psobject]')
  PayEvents = (New-Object 'System.Collections.Concurrent.ConcurrentQueue[psobject]')
})

function Enqueue-Log([string]$level, [string]$msg) {
  $shared.Logs.Enqueue([PSCustomObject]@{
    Time = (Get-Date -Format "HH:mm:ss")
    Level = $level
    Message = $msg
  })
}

# ==============================================================================
# Runspace 1: Local Full Admin Web Server (http://127.0.0.1:4310) Online+Offline
# ==============================================================================
$httpServerCode = {
  param($cfg, $pcName, $TempDir, $WebDistDir, $SnapshotPath, $OutboxPath, $localPort, $shared, $HelperScriptPath)
  Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName ReachFramework -ErrorAction SilentlyContinue
  . $HelperScriptPath
  Initialize-PrintFlowTls

  function Push-HttpLog([string]$lvl, [string]$txt) {
    $shared.Logs.Enqueue([PSCustomObject]@{ Time = (Get-Date -Format "HH:mm:ss"); Level = $lvl; Message = $txt })
  }
  function Get-MimeType([string]$filePath) {
    switch ([IO.Path]::GetExtension($filePath).ToLower()) {
      ".html" { "text/html; charset=utf-8" }
      ".js"   { "application/javascript; charset=utf-8" }
      ".mjs"  { "application/javascript; charset=utf-8" }
      ".css"  { "text/css; charset=utf-8" }
      ".json" { "application/json; charset=utf-8" }
      ".svg"  { "image/svg+xml" }
      ".png"  { "image/png" }
      ".jpg"  { "image/jpeg" }
      ".jpeg" { "image/jpeg" }
      ".ico"  { "image/x-icon" }
      ".woff2" { "font/woff2" }
      ".wasm" { "application/wasm" }
      default { "application/octet-stream" }
    }
  }
  function Write-HttpJson($ctx, [int]$status, $obj) {
    $json = if ($obj -is [string]) { $obj } else { ($obj | ConvertTo-Json -Depth 12 -Compress) }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $ctx.Response.StatusCode = $status
    $ctx.Response.ContentType = "application/json; charset=utf-8"
    $ctx.Response.Headers["Access-Control-Allow-Origin"] = "*"
    $ctx.Response.ContentLength64 = $bytes.Length
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $ctx.Response.Close()
  }
  function Read-SnapshotJson {
    if (Test-Path $SnapshotPath) {
      try { return (Get-Content -Path $SnapshotPath -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { }
    }
    return $null
  }
  function Add-OutboxMutation([string]$type, [string]$shopId, $payloadObj) {
    $list = @()
    if (Test-Path $OutboxPath) {
      try {
        $existing = Get-Content -Path $OutboxPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($existing) { $list = @($existing) }
      } catch { }
    }
    $mut = [PSCustomObject]@{
      mutationId = "pc-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())-$(Get-Random -Maximum 9999)"
      type = $type
      shopId = $shopId
      payload = $payloadObj
      createdAt = (Get-Date).ToUniversalTime().ToString("o")
    }
    $list += $mut
    if ($list.Count -gt 120) { $list = $list[($list.Count - 120)..($list.Count - 1)] }
    $list | ConvertTo-Json -Depth 12 | Set-Content -Path $OutboxPath -Encoding UTF8
    $shared.OutboxCount = $list.Count
    return $mut
  }

  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://127.0.0.1:$localPort/")
  try {
    $listener.Start()
    $shared.LocalHttpUp = $true
    Push-HttpLog "OK" "Local Offline+Online Admin Web Server listening at http://127.0.0.1:$localPort/admin"
  } catch {
    Push-HttpLog "WARN" "Could not bind local port $localPort ($($_.Exception.Message))"
    return
  }

  while ($shared.Running -and $listener.IsListening) {
    try {
      $ar = $listener.BeginGetContext($null, $null)
      while (-not $ar.AsyncWaitHandle.WaitOne(250)) {
        if (-not $shared.Running) { break }
      }
      if (-not $shared.Running) { break }
      $ctx = $listener.EndGetContext($ar)
      $req = $ctx.Request
      $rawUrl = $req.RawUrl
      $pathOnly = ($rawUrl -split '\?')[0]
      $method = $req.HttpMethod.ToUpper()

      if ($method -eq "OPTIONS") {
        $ctx.Response.StatusCode = 204
        $ctx.Response.Headers["Access-Control-Allow-Origin"] = "*"
        $ctx.Response.Headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,PATCH,DELETE,OPTIONS"
        $ctx.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type,Authorization,X-Agent-Key"
        $ctx.Response.Close()
        continue
      }

      if ($pathOnly -eq "/api/local/health") {
        Write-HttpJson $ctx 200 @{
          ok = $true
          connected = [bool]$shared.Connected
          serverUrl = [string]$shared.ServerUrl
          shopId = [string]$shared.ShopId
          pcName = $pcName
          outboxCount = [int]$shared.OutboxCount
        }
        continue
      }

      if ($pathOnly -eq "/api/local/printers") {
        $allP = Get-PrintFlowPrinterPayload
        $readyOnly = @($allP | Where-Object { $_.isReady -eq $true })
        Write-HttpJson $ctx 200 @{
          ok = $true
          pcName = $pcName
          printers = $readyOnly
          allPrinters = $allP
        }
        continue
      }

      if ($pathOnly -eq "/api/local/shutdown" -and $method -eq "POST") {
        Write-HttpJson $ctx 200 @{ ok = $true; shuttingDown = $true }
        $shared.Running = $false
        continue
      }

      if ($pathOnly -eq "/api/local/show-ui" -and $method -eq "POST") {
        $shared.ShowUiRequested = $true
        Write-HttpJson $ctx 200 @{ ok = $true; shown = $true }
        continue
      }

      if ($pathOnly -eq "/api/local/sync" -and $method -eq "POST") {
        $shared.SyncNow = $true
        $shared.SyncOutboxNow = $true
        Write-HttpJson $ctx 200 @{ ok = $true; queued = $true }
        continue
      }

      if ($pathOnly -eq "/api/local/print" -and $method -eq "POST") {
        $sr = New-Object System.IO.StreamReader($req.InputStream, $req.ContentEncoding)
        $bodyTxt = $sr.ReadToEnd()
        $sr.Close()
        try {
          $bodyObj = $bodyTxt | ConvertFrom-Json
          $b64 = [string]$bodyObj.fileBase64
          if (-not $b64) { Write-HttpJson $ctx 400 @{ error = "Missing fileBase64" }; continue }
          $bytes = [Convert]::FromBase64String($b64)
          $safeName = [IO.Path]::GetFileName([string]$bodyObj.filename)
          if (-not $safeName) { $safeName = "offline-doc.pdf" }
          $ext = [IO.Path]::GetExtension($safeName)
          $tmpFile = Join-Path $TempDir ("local-" + [Guid]::NewGuid().ToString("N").Substring(0,8) + $ext)
          [IO.File]::WriteAllBytes($tmpFile, $bytes)
          $fakeJob = [PSCustomObject]@{
            code = "PC-OFF"
            originalFilename = $safeName
            fileExtension = $ext
            printerProfile = [string]$bodyObj.printerProfile
            isPhotoSheet = ($bodyObj.printerProfile -eq "high_photo_glossy")
            options = [PSCustomObject]@{
              copies = if ($bodyObj.copies) { [int]$bodyObj.copies } else { 1 }
              sides = if ($bodyObj.duplex) { "double" } else { "single" }
              colorMode = if ($bodyObj.printerProfile -eq "standard_bw") { "bw" } else { "color" }
              paperSize = if ($bodyObj.paperSize) { [string]$bodyObj.paperSize } else { "A4" }
              pageRange = "all"
              orientation = "auto"
            }
          }
          $outcome = Print-JobFileLocal $fakeJob $tmpFile ([string]$bodyObj.printerName) $false $pcName
          Remove-Item $tmpFile -Force -ErrorAction SilentlyContinue
          $shared.JobsPrinted = [int]$shared.JobsPrinted + 1
          Push-HttpLog "OK" "Offline Counter Direct Print: $safeName -> $outcome"
          Write-HttpJson $ctx 200 @{ ok = $true; message = $outcome }
        } catch {
          Write-HttpJson $ctx 500 @{ error = [string]$_.Exception.Message }
        }
        continue
      }

      # Prevent EventSource (/api/events) from blocking the HttpListener loop when running locally
      if ($pathOnly -eq "/api/events") {
        $sseBytes = [System.Text.Encoding]::UTF8.GetBytes("retry: 6000`nevent: ping`ndata: {`"localRuntime`":true}`n`n")
        $ctx.Response.StatusCode = 200
        $ctx.Response.ContentType = "text/event-stream; charset=utf-8"
        $ctx.Response.Headers["Cache-Control"] = "no-cache"
        $ctx.Response.Headers["Access-Control-Allow-Origin"] = "*"
        $ctx.Response.ContentLength64 = $sseBytes.Length
        $ctx.Response.OutputStream.Write($sseBytes, 0, $sseBytes.Length)
        $ctx.Response.Close()
        continue
      }

      # API Reverse Proxy + Automatic Offline Snapshot/Outbox Bridge
      if ($pathOnly.StartsWith("/api/")) {
        $activeServer = ([string]$shared.ServerUrl).Trim().TrimEnd('/')
        $reqBodyBytes = $null
        if ($req.HasEntityBody) {
          $msIn = New-Object System.IO.MemoryStream
          $req.InputStream.CopyTo($msIn)
          $reqBodyBytes = $msIn.ToArray()
          $msIn.Dispose()
        }

        if (-not $script:LastProxyFailUtc) { $script:LastProxyFailUtc = [DateTime]::MinValue }
        $skipUpstreamTemporarily = (([DateTime]::UtcNow - $script:LastProxyFailUtc).TotalSeconds -lt 8)

        $proxiedOk = $false
        if ($activeServer -and (-not $skipUpstreamTemporarily)) {
          try {
            $activeBaseServer = ($activeServer -replace '/admin/?$', '').TrimEnd('/')
            $targetsToTry = @("$activeBaseServer$rawUrl")
            if (-not $pathOnly.StartsWith("/api/index.php")) {
              $qPart = if ($rawUrl.IndexOf('?') -ge 0) { $rawUrl.Substring($rawUrl.IndexOf('?') + 1) } else { "" }
              $altTarget = "$activeBaseServer/api/index.php?_route=$([uri]::EscapeDataString($pathOnly))" + $(if ($qPart) { "&$qPart" } else { "" })
              $targetsToTry += $altTarget
            }
            $upStatus = 200
            $respBytes = [byte[]]@()
            $upRespType = "application/json; charset=utf-8"
            for ($ti = 0; $ti -lt $targetsToTry.Count; $ti++) {
              $upReq = [System.Net.HttpWebRequest]::Create($targetsToTry[$ti])
              $upReq.Method = $method
              $upReq.Timeout = if ($shared.Connected) { 9000 } else { 3500 }
              $upReq.ReadWriteTimeout = 15000
              $upReq.AllowAutoRedirect = $false
              if ($req.ContentType) { $upReq.ContentType = $req.ContentType }
              foreach ($hk in @("Authorization", "X-Agent-Key", "X-Customer-Token", "X-Client-Device-Id")) {
                $hv = $req.Headers[$hk]
                if ($hv) { $upReq.Headers[$hk] = $hv }
              }
              if ($reqBodyBytes -and $reqBodyBytes.Length -gt 0 -and $method -notin @("GET", "HEAD")) {
                $upReq.ContentLength = $reqBodyBytes.Length
                $outS = $upReq.GetRequestStream()
                $outS.Write($reqBodyBytes, 0, $reqBodyBytes.Length)
                $outS.Close()
              }
              $upResp = $null
              $upStatus = 200
              try {
                $upResp = [System.Net.HttpWebResponse]$upReq.GetResponse()
                $upStatus = [int]$upResp.StatusCode
              } catch [System.Net.WebException] {
                if ($_.Exception.Response) {
                  $upResp = [System.Net.HttpWebResponse]$_.Exception.Response
                  $upStatus = [int]$upResp.StatusCode
                } else {
                  throw
                }
              }
              $msOut = New-Object System.IO.MemoryStream
              $upStream = $upResp.GetResponseStream()
              if ($upStream) {
                $upStream.CopyTo($msOut)
                $upStream.Close()
              }
              $respBytes = $msOut.ToArray()
              $upRespType = if ($upResp.ContentType) { $upResp.ContentType } else { "application/json; charset=utf-8" }
              $upResp.Close()
              if ($upStatus -ne 404) { break }
            }
            $shared.Connected = $true

            if ($upStatus -eq 200 -and $pathOnly -eq "/api/admin/offline-snapshot") {
              [IO.File]::WriteAllBytes($SnapshotPath, $respBytes)
            }
            $ctx.Response.StatusCode = $upStatus
            $ctx.Response.ContentType = $upRespType
            $ctx.Response.Headers["Access-Control-Allow-Origin"] = "*"
            $ctx.Response.ContentLength64 = $respBytes.Length
            $ctx.Response.OutputStream.Write($respBytes, 0, $respBytes.Length)
            $ctx.Response.Close()
            $proxiedOk = $true
          } catch {
            $shared.Connected = $false
            $script:LastProxyFailUtc = [DateTime]::UtcNow
          }
        }
        if ($proxiedOk) { continue }

        # Offline Fallback Handlers when Internet is Down
        $snap = Read-SnapshotJson
        $shopList = if ($snap -and $snap.shops) { @($snap.shops) } else { @() }
        if ($pathOnly -eq "/api/auth/status") {
          Write-HttpJson $ctx 200 @{
            configured = $true
            envControlled = $false
            authenticated = $true
            role = "super_admin"
            shopId = $null
            shopName = [string]$shared.ShopName
            offlineMode = $true
            offlineToken = "pf-local-offline-session"
            shops = @($shopList | ForEach-Object { @{ id = $_.id; slug = $_.slug; shopName = $_.settings.shopName; ownerPasswordConfigured = [bool]$_.ownerPasswordConfigured } })
          }
          continue
        }
        if (($pathOnly -eq "/api/auth/login" -or $pathOnly -eq "/api/auth/setup") -and $method -eq "POST") {
          $bodyObj = $null
          if ($reqBodyBytes) { try { $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json } catch { } }
          $reqShopId = if ($bodyObj -and $bodyObj.shopId) { [string]$bodyObj.shopId } else { "" }
          $loginRole = if ($reqShopId) { "shop_owner" } else { "super_admin" }
          $matchedShop = if ($reqShopId) { $shopList | Where-Object { $_.id -eq $reqShopId -or $_.slug -eq $reqShopId } | Select-Object -First 1 } else { $null }
          Write-HttpJson $ctx 200 @{
            ok = $true
            token = "pf-local-offline-session"
            role = $loginRole
            shopId = if ($matchedShop) { [string]$matchedShop.id } elseif ($reqShopId) { $reqShopId } else { $null }
            shopName = if ($matchedShop -and $matchedShop.settings) { [string]$matchedShop.settings.shopName } else { [string]$shared.ShopName }
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/offline-snapshot") {
          if ($snap) { Write-HttpJson $ctx 200 $snap } else {
            Write-HttpJson $ctx 200 @{
              serverTime = (Get-Date).ToUniversalTime().ToString("o")
              role = "super_admin"
              shops = @()
              jobs = @()
              batches = @()
              services = @()
              serviceRequests = @()
              announcements = @()
              customers = @()
              offlineMode = $true
            }
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/offline-sync" -and $method -eq "POST") {
          Write-HttpJson $ctx 200 @{ ok = $true; appliedIds = @(); errors = @(); offlineQueued = $true; snapshot = $snap }
          continue
        }
        if ($pathOnly -eq "/api/admin/printers/system") {
          $allP = Get-PrintFlowPrinterPayload
          $readyOnly = @($allP | Where-Object { $_.isReady -eq $true })
          Write-HttpJson $ctx 200 @{
            printers = $readyOnly
            osPlatform = "windows-offline"
            osPrinterCount = $readyOnly.Count
            agentPrinterCount = $allP.Count
            readyCount = $readyOnly.Count
            totalDetectedCount = $allP.Count
            filteredOutCount = [Math]::Max(0, $allP.Count - $readyOnly.Count)
            pcAgentOnline = $true
            agentSyncedAt = (Get-Date).ToUniversalTime().ToString("o")
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/jobs") {
          $jobsArr = if ($snap -and $snap.jobs) { @($snap.jobs) } else { @() }
          Write-HttpJson $ctx 200 @{
            role = "super_admin"
            scopedShopId = $null
            jobs = $jobsArr
            shops = $shopList
            stats = @{ totalJobs = $jobsArr.Count; paidJobs = @($jobsArr | Where-Object { $_.paymentStatus -eq "paid" }).Count; completedJobs = @($jobsArr | Where-Object { $_.printStatus -eq "completed" }).Count; pendingJobs = @($jobsArr | Where-Object { $_.printStatus -eq "queued" }).Count; whatsappJobs = 0; totalRevenue = 0; totalPagesPrinted = 0 }
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/shops") {
          Write-HttpJson $ctx 200 @{ shops = $shopList; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/customers") {
          Write-HttpJson $ctx 200 @{ customers = if ($snap -and $snap.customers) { @($snap.customers) } else { @() }; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/services") {
          if ($method -eq "POST" -and $reqBodyBytes) {
            $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json
            $sId = if ($bodyObj.shopId) { [string]$bodyObj.shopId } else { [string]$shared.ShopId }
            $null = Add-OutboxMutation "upsert_service" $sId $bodyObj
            Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true; service = $bodyObj }
          } else {
            Write-HttpJson $ctx 200 @{ services = if ($snap -and $snap.services) { @($snap.services) } else { @() }; offlineMode = $true }
          }
          continue
        }
        if ($pathOnly -match '^/api/admin/services/([^/]+)$' -and $method -eq "DELETE") {
          $svcId = $Matches[1]
          $null = Add-OutboxMutation "delete_service" ([string]$shared.ShopId) @{ id = $svcId }
          Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/announcements") {
          if ($method -eq "POST" -and $reqBodyBytes) {
            $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json
            $sId = if ($bodyObj.shopId) { [string]$bodyObj.shopId } else { [string]$shared.ShopId }
            $null = Add-OutboxMutation "upsert_announcement" $sId $bodyObj
            Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true; announcement = $bodyObj }
          } else {
            Write-HttpJson $ctx 200 @{ announcements = if ($snap -and $snap.announcements) { @($snap.announcements) } else { @() }; offlineMode = $true }
          }
          continue
        }
        if ($pathOnly -match '^/api/admin/announcements/([^/]+)$' -and $method -eq "DELETE") {
          $annId = $Matches[1]
          $null = Add-OutboxMutation "delete_announcement" ([string]$shared.ShopId) @{ id = $annId }
          Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/service-requests") {
          Write-HttpJson $ctx 200 @{ requests = if ($snap -and $snap.serviceRequests) { @($snap.serviceRequests) } else { @() }; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/commission" -or $pathOnly -eq "/api/admin/commission/overview") {
          $ledgers = @($shopList | ForEach-Object {
            @{ shopId = $_.id; shopName = if ($_.settings) { $_.settings.shopName } else { $_.id }; shopSlug = $_.slug; commissionPercent = if ($_.settings -and $_.settings.payment) { [double]$_.settings.payment.commissionPercent } else { 0 }; grossRevenue = 0; commissionEarned = 0; commissionSettled = 0; pendingCommissionSubmission = 0; pendingDue = 0; shopNetAmount = 0 }
          })
          Write-HttpJson $ctx 200 @{
            role = "super_admin"
            platformSettings = if ($snap -and $snap.platformSettings) { $snap.platformSettings } else { @{ adminCommissionUpiId = ""; adminCommissionPayeeName = "PrintFlow Platform Admin"; commissionNote = "Offline Cached View" } }
            shops = $ledgers
            payouts = if ($snap -and $snap.payouts) { @($snap.payouts) } else { @() }
            totals = @{ grossRevenue = 0; commissionEarned = 0; commissionSettled = 0; pendingDue = 0 }
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/analytics") {
          $jobsArr = if ($snap -and $snap.jobs) { @($snap.jobs) } else { @() }
          Write-HttpJson $ctx 200 @{
            days = 14
            shopFilter = "all"
            summary = @{ totalRevenue = 0; totalJobs = $jobsArr.Count; paidJobs = @($jobsArr | Where-Object { $_.paymentStatus -eq "paid" }).Count; totalPages = 0; bwPages = 0; colorPages = 0; avgOrderValue = 0; peakHourLabel = "Offline"; peakHourJobs = 0; topShopName = [string]$shared.ShopName; topShopRevenue = 0 }
            dailyVolume = @()
            shopsMeta = @()
            revenueTrendsPerShop = @()
            peakHours = @()
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/chat/threads" -or $pathOnly -eq "/api/admin/chat/messages") {
          Write-HttpJson $ctx 200 @{ threads = @(); messages = @(); voiceCallSettings = @{ enabled = $true }; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/chat/call-settings") {
          Write-HttpJson $ctx 200 @{ enabled = $true; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/chat/messages" -or $pathOnly -eq "/api/chat/call/poll") {
          Write-HttpJson $ctx 200 @{ messages = @(); signals = @(); voiceCallEnabled = $false; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/admin/integration-status") {
          Write-HttpJson $ctx 200 @{
            whatsappTokenSet = $false
            whatsappVerifySet = $false
            whatsappPhoneIdSet = $false
            paymentSecretSet = $false
            adminEnvOverride = $false
            webhookUrl = ""
            paymentWebhookUrl = ""
            offlineRuntime = $true
            storage = "local-pc-offline"
            runtime = "Windows Admin PC Software (Offline+Online)"
          }
          continue
        }
        if ($pathOnly -eq "/api/public/config") {
          $activeShop = if ($shopList.Count -gt 0) { $shopList[0] } else { $null }
          $st = if ($activeShop -and $activeShop.settings) { $activeShop.settings } else { $null }
          $pubShops = @($shopList | ForEach-Object {
            @{
              id = $_.id
              slug = $_.slug
              shopName = if ($_.settings) { $_.settings.shopName } else { [string]$shared.ShopName }
              shopAddress = if ($_.settings) { $_.settings.shopAddress } else { "" }
              upiId = if ($_.settings -and $_.settings.payment) { $_.settings.payment.upiId } else { "" }
              whatsappNumber = if ($_.settings -and $_.settings.whatsapp) { $_.settings.whatsapp.businessNumber } else { "" }
              whatsappEnabled = if ($_.settings -and $_.settings.whatsapp) { [bool]$_.settings.whatsapp.enabled } else { $false }
            }
          })
          Write-HttpJson $ctx 200 @{
            shopId = if ($activeShop) { [string]$activeShop.id } else { [string]$shared.ShopId }
            shopSlug = if ($activeShop) { [string]$activeShop.slug } else { "main" }
            shopName = if ($st -and $st.shopName) { [string]$st.shopName } else { [string]$shared.ShopName }
            shopTagline = if ($st -and $st.shopTagline) { [string]$st.shopTagline } else { "Offline Local Admin Mode" }
            shopAddress = if ($st -and $st.shopAddress) { [string]$st.shopAddress } else { "" }
            pricing = if ($st -and $st.pricing) { $st.pricing } else { @{ bwPerPage = 2; colorPerPage = 10; duplexDiscountPercent = 10; a3Multiplier = 2; photo4x6Rate = 25; photoPerPage = 30; currency = "INR"; currencySymbol = "Rs." } }
            payment = if ($st -and $st.payment) { $st.payment } else { @{ gateway = "upi_qr"; upiId = ""; payeeName = [string]$shared.ShopName; autoVerifyUpi = $false } }
            printers = if ($st -and $st.printers) { $st.printers } else { @{ bwPrinterName = ""; colorPrinterName = ""; photoPrinterName = ""; bridgeMode = "windows_agent"; pcAgentOnline = $true; paperTrayRemaining = 500 } }
            whatsapp = if ($st -and $st.whatsapp) { $st.whatsapp } else { @{ enabled = $false; businessNumber = ""; defaultColorMode = "bw" } }
            formats = if ($st -and $st.formats) { $st.formats } else { @{ allowPdf = $true; allowImages = $true; maxFileSizeMb = 25 } }
            loyalty = if ($st -and $st.loyalty) { $st.loyalty } else { @{ enabled = $false } }
            adsense = @{ enabled = $false; publisherId = ""; topBannerSlotId = ""; bottomBannerSlotId = ""; adFormat = "auto" }
            delivery = if ($st -and $st.delivery) { $st.delivery } else { @{ enabled = $false } }
            websiteTheme = if ($st -and $st.websiteTheme) { $st.websiteTheme } else { $null }
            accessPermissions = if ($st -and $st.accessPermissions) { $st.accessPermissions } else { $null }
            voiceCallEnabled = $false
            announcements = if ($snap -and $snap.announcements) { @($snap.announcements) } else { @() }
            services = if ($snap -and $snap.services) { @($snap.services) } else { @() }
            shops = $pubShops
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/public/queue") {
          Write-HttpJson $ctx 200 @{ jobs = if ($snap -and $snap.jobs) { @($snap.jobs) } else { @() }; offlineMode = $true }
          continue
        }
        if ($pathOnly -eq "/api/public/bootstrap") {
          $activeShop = if ($shopList.Count -gt 0) { $shopList[0] } else { $null }
          Write-HttpJson $ctx 200 @{
            activeShop = $activeShop
            shops = $shopList
            services = if ($snap -and $snap.services) { @($snap.services) } else { @() }
            announcements = if ($snap -and $snap.announcements) { @($snap.announcements) } else { @() }
            offlineMode = $true
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/settings") {
          if ($method -eq "PUT" -and $reqBodyBytes) {
            $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json
            $sId = if ($bodyObj.shopId) { [string]$bodyObj.shopId } else { [string]$shared.ShopId }
            $null = Add-OutboxMutation "update_settings" $sId $bodyObj
            Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true; settings = $bodyObj }
          } else {
            $sTarget = if ($shopList.Count -gt 0) { $shopList[0].settings } else { $null }
            Write-HttpJson $ctx 200 @{ settings = $sTarget; offlineMode = $true }
          }
          continue
        }
        if ($pathOnly -match '^/api/admin/jobs/([^/]+)/action$' -and $method -eq "POST" -and $reqBodyBytes) {
          $jid = $Matches[1]
          $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json
          $null = Add-OutboxMutation "job_action" ([string]$shared.ShopId) @{ jobId = $jid; action = $bodyObj.action; status = $bodyObj.status; stage = $bodyObj.stage; message = $bodyObj.message; note = $bodyObj.note }
          Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true }
          continue
        }

        Write-HttpJson $ctx 503 @{ error = "Offline mode: endpoint unavailable without internet"; offlineMode = $true }
        continue
      }

      # Static SPA Files from %LOCALAPPDATA%\PrintFlowAdminPC\web-dist\
      $cleanRel = ($pathOnly.TrimStart('/') -replace '/', '\')
      if (-not $cleanRel) { $cleanRel = "index.html" }
      $fullWebRoot = [IO.Path]::GetFullPath($WebDistDir)
      $candidate = [IO.Path]::GetFullPath((Join-Path $fullWebRoot $cleanRel))
      if (-not $candidate.StartsWith($fullWebRoot) -or -not (Test-Path $candidate -PathType Leaf)) {
        $candidate = Join-Path $fullWebRoot "index.html"
      }
      if (Test-Path $candidate -PathType Leaf) {
        $bytes = [IO.File]::ReadAllBytes($candidate)
        $ctx.Response.StatusCode = 200
        $ctx.Response.ContentType = Get-MimeType $candidate
        if ($candidate -notmatch '\\assets\\') {
          $ctx.Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
          $ctx.Response.Headers["Pragma"] = "no-cache"
        } else {
          $ctx.Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable"
        }
        $ctx.Response.ContentLength64 = $bytes.Length
        $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        $ctx.Response.Close()
      } else {
        $html = "<html><body style='font-family:Segoe UI;padding:32px'><h2>PrintFlow Local Runtime Preparing Offline Web Bundle...</h2><p>Wait 5 seconds while initial bundle syncs from server, then refresh.</p></body></html>"
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($html)
        $ctx.Response.StatusCode = 200
        $ctx.Response.ContentType = "text/html; charset=utf-8"
        $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        $ctx.Response.Close()
      }
    } catch {
      # Keep HttpListener resilient across closed client tabs
    }
  }
  try { $listener.Stop(); $listener.Close() } catch { }
}

# ==============================================================================
# Runspace 2: Background Sync, Printer Agent, Two-Way Outbox & Edge CDP Automation
# ==============================================================================
$workerCode = {
  param($cfg, $pcName, $TempDir, $InstallDir, $WebDistDir, $SnapshotPath, $OutboxPath, $AutomationTempDir, $cdpPort, $shared, $HelperScriptPath)
  Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName ReachFramework -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
  . $HelperScriptPath
  Initialize-PrintFlowTls

  function Push-Log([string]$lvl, [string]$txt) {
    $shared.Logs.Enqueue([PSCustomObject]@{ Time = (Get-Date -Format "HH:mm:ss"); Level = $lvl; Message = $txt })
  }
  function Push-JobEvent([string]$code, [string]$file, [string]$printer, [string]$status, [string]$detail) {
    $shared.JobEvents.Enqueue([PSCustomObject]@{
      Time = (Get-Date -Format "HH:mm:ss"); Code = $code; File = $file; Printer = $printer; Status = $status; Detail = $detail
    })
  }

  $WebDistVersionPath = Join-Path $InstallDir "web-dist-version.txt"
  $script:LastWebBundleAttemptUtc = [DateTime]::MinValue
  $script:WebBundleUpdating = $false
  function Sync-LocalWebDistBundleIfNeeded([string]$remoteVer, [string]$activeServer, $headers) {
    $rv = if ($remoteVer) { $remoteVer.Trim() } else { "" }
    if (-not $rv -or $script:WebBundleUpdating) { return }
    $localVer = ""
    if (Test-Path $WebDistVersionPath) {
      try { $localVer = (Get-Content -Path $WebDistVersionPath -Raw -ErrorAction SilentlyContinue).Trim() } catch { $localVer = "" }
    }
    $hasIndex = Test-Path (Join-Path $WebDistDir "index.html") -PathType Leaf
    if ($hasIndex -and ($localVer -eq $rv)) { return }
    if (([DateTime]::UtcNow - $script:LastWebBundleAttemptUtc).TotalSeconds -lt 60) { return }
    $script:LastWebBundleAttemptUtc = [DateTime]::UtcNow
    $script:WebBundleUpdating = $true
    $tmpZip = Join-Path $InstallDir "web-dist-update.zip"
    $nextDir = Join-Path $InstallDir "web-dist-next"
    try {
      if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue }
      if (Test-Path $nextDir) { Remove-Item $nextDir -Recurse -Force -ErrorAction SilentlyContinue }
      $bundleUpResp = Invoke-WebRequest -Uri "$activeServer/api/agent/offline-bundle" -Headers $headers -OutFile $tmpZip -PassThru -TimeoutSec 60
      $isZipUp = $false
      if ((Test-Path $tmpZip) -and ((Get-Item $tmpZip).Length -gt 2048)) {
        try {
          $fsH = [System.IO.File]::OpenRead($tmpZip)
          $z0 = $fsH.ReadByte(); $z1 = $fsH.ReadByte()
          $fsH.Close()
          if ($z0 -eq 0x50 -and $z1 -eq 0x4B) { $isZipUp = $true }
        } catch { $isZipUp = $false }
      }
      if ($isZipUp) {
        New-Item -ItemType Directory -Force -Path $nextDir | Out-Null
        [System.IO.Compression.ZipFile]::ExtractToDirectory($tmpZip, $nextDir)
        if (Test-Path (Join-Path $nextDir "index.html") -PathType Leaf) {
          New-Item -ItemType Directory -Force -Path $WebDistDir | Out-Null
          Get-ChildItem -Path $WebDistDir -Force -ErrorAction SilentlyContinue | ForEach-Object {
            Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
          }
          Get-ChildItem -Path $nextDir -Force | ForEach-Object {
            Copy-Item $_.FullName -Destination (Join-Path $WebDistDir $_.Name) -Recurse -Force
          }
          $rv | Set-Content -Path $WebDistVersionPath -Encoding UTF8 -NoNewline
          Push-Log "OK" "Auto-updated Local Admin Web UI bundle ($rv). Reload browser tab if open."
        }
      }
    } catch {
      Push-Log "WARN" "Local Admin UI auto-update deferred: $($_.Exception.Message)"
    } finally {
      $script:WebBundleUpdating = $false
      if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue }
      if (Test-Path $nextDir) { Remove-Item $nextDir -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }

  # Windows Installed Browser CDP WebSocket Helper for Main Admin Guided Form Automation
  $script:CdpMsgId = 100
  $script:ActiveAutomationBrowserExe = ""
  $script:ActiveAutomationBrowserPid = 0
  function Resolve-SelectedAutomationBrowser([string]$preferredId, [string]$preferredExe) {
    $customCheck = if ($preferredExe) { $preferredExe } else { [string]$shared.BrowserExePath }
    $installed = @(Get-PrintFlowInstalledBrowsers $customCheck)
    if ($installed.Count -eq 0) { throw "No compatible browser found on this PC. Install Edge, Chrome, or Brave." }

    $targetExe = if ($preferredExe) { $preferredExe.Trim() } else { "" }
    if ($targetExe -and ($targetExe -match '\.exe$') -and (Test-Path -LiteralPath $targetExe -PathType Leaf)) {
      if ($targetExe -match 'firefox\.exe$') {
        throw "Mozilla Firefox does not support Chromium CDP Auto-Fill. Select Edge, Chrome, Brave, Vivaldi, or Opera."
      }
      $hit = $installed | Where-Object { $_.executablePath -ieq $targetExe } | Select-Object -First 1
      if ($hit) { return $hit }
      return @{ id = "custom"; name = [IO.Path]::GetFileNameWithoutExtension($targetExe); executablePath = $targetExe; cdpSupported = $true }
    }

    $idToUse = ""
    if ($preferredId -and $preferredId -ne "auto") {
      $idToUse = $preferredId.Trim().ToLower()
    } elseif ($shared.BrowserId -and $shared.BrowserId -ne "auto") {
      $idToUse = ([string]$shared.BrowserId).Trim().ToLower()
    }

    if ($idToUse -eq "custom" -and $shared.BrowserExePath -and (Test-Path -LiteralPath ([string]$shared.BrowserExePath) -PathType Leaf)) {
      return @{ id = "custom"; name = [IO.Path]::GetFileNameWithoutExtension([string]$shared.BrowserExePath); executablePath = [string]$shared.BrowserExePath; cdpSupported = $true }
    }
    if ($idToUse) {
      $matched = $installed | Where-Object { $_.id -eq $idToUse -or $_.engine -eq $idToUse } | Select-Object -First 1
      if ($matched) {
        if (-not $matched.cdpSupported) {
          throw "$($matched.name) does not support Chromium CDP Auto-Fill. Select Edge, Chrome, Brave, Vivaldi, or Opera."
        }
        return $matched
      }
    }
    $firstCdp = $installed | Where-Object { $_.cdpSupported -eq $true } | Select-Object -First 1
    if (-not $firstCdp) { throw "No Chromium CDP-compatible browser (Edge/Chrome/Brave) found on this PC." }
    return $firstCdp
  }

  function Ensure-AutomationBrowser([int]$port, [string]$baseProfileRoot, [string]$startUrl, [string]$preferredId = "", [string]$preferredExe = "") {
    $chosen = Resolve-SelectedAutomationBrowser $preferredId $preferredExe
    $browserExe = [string]$chosen.executablePath
    $safeTag = ([string]$chosen.id) -replace '[^a-zA-Z0-9_-]', ''
    if (-not $safeTag) { $safeTag = "default" }
    $profileDir = Join-Path $baseProfileRoot "AutomationBrowserProfile_$safeTag"

    $existingTabs = $null
    try {
      $existingTabs = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 2
    } catch { }

    if ($existingTabs -and $existingTabs.Count -gt 0) {
      $sameBrowser = ($script:ActiveAutomationBrowserExe -and ($script:ActiveAutomationBrowserExe -ieq $browserExe))
      if (-not $sameBrowser) {
        try {
          $verInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2
          $uaStr = if ($verInfo -and $verInfo.Browser) { [string]$verInfo.Browser } else { "" }
          if (($chosen.engine -eq "edge" -and $uaStr -match 'Edg/') -or
              ($chosen.engine -eq "chrome" -and $uaStr -match 'Chrome/' -and $uaStr -notmatch 'Edg/' -and $uaStr -notmatch 'OPR/') -or
              ($chosen.engine -eq "opera" -and $uaStr -match 'OPR/')) {
            $sameBrowser = $true
            $script:ActiveAutomationBrowserExe = $browserExe
          }
        } catch { }
      }
      if ($sameBrowser) { return $existingTabs }

      # Close only our previous PrintFlow automation browser instance cleanly before switching browsers
      try {
        $verInfo2 = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2
        if ($verInfo2 -and $verInfo2.webSocketDebuggerUrl) {
          $wsB = Connect-CdpWebSocket ([string]$verInfo2.webSocketDebuggerUrl)
          try { $null = Invoke-CdpCommand $wsB "Browser.close" @{} } finally { $wsB.Dispose() }
          Start-Sleep -Milliseconds 1200
        }
      } catch { }
      if ($script:ActiveAutomationBrowserPid -gt 0) {
        try {
          $pOld = Get-Process -Id $script:ActiveAutomationBrowserPid -ErrorAction SilentlyContinue
          if ($pOld -and -not $pOld.HasExited) { $pOld.Kill() }
        } catch { }
        Start-Sleep -Milliseconds 700
      }
    }

    New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
    $argArr = @(
      "--remote-debugging-port=$port",
      "--user-data-dir=`"$profileDir`"",
      "--no-first-run",
      "--new-window",
      "`"$startUrl`""
    )
    $proc = Start-Process -FilePath $browserExe -ArgumentList $argArr -PassThru
    $script:ActiveAutomationBrowserExe = $browserExe
    $script:ActiveAutomationBrowserPid = if ($proc) { [int]$proc.Id } else { 0 }
    Push-Log "INFO" "Launched Automation Browser: $($chosen.name) ($browserExe)"
    Start-Sleep -Seconds 3
    return (Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 5)
  }

  function Connect-CdpWebSocket([string]$wsUrl) {
    $ws = New-Object System.Net.WebSockets.ClientWebSocket
    $cts = New-Object System.Threading.CancellationTokenSource(12000)
    $null = $ws.ConnectAsync([Uri]$wsUrl, $cts.Token).GetAwaiter().GetResult()
    return $ws
  }

  function Invoke-CdpCommand($ws, [string]$method, $paramsObj) {
    $script:CdpMsgId++
    $targetId = $script:CdpMsgId
    $payload = @{ id = $targetId; method = $method }
    if ($null -ne $paramsObj) { $payload.params = $paramsObj }
    $json = $payload | ConvertTo-Json -Depth 12 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $seg = New-Object System.ArraySegment[byte]($bytes, 0, $bytes.Length)
    $ctsSend = New-Object System.Threading.CancellationTokenSource(10000)
    $ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ctsSend.Token).GetAwaiter().GetResult() | Out-Null

    $buf = New-Object byte[] 65536
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
      $ms = New-Object System.IO.MemoryStream
      do {
        $rSeg = New-Object System.ArraySegment[byte]($buf, 0, $buf.Length)
        $ctsRecv = New-Object System.Threading.CancellationTokenSource(12000)
        $res = $ws.ReceiveAsync($rSeg, $ctsRecv.Token).GetAwaiter().GetResult()
        if ($res.Count -gt 0) { $ms.Write($buf, 0, $res.Count) }
      } while (-not $res.EndOfMessage)
      $txt = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
      $ms.Dispose()
      if ($txt) {
        $msg = $txt | ConvertFrom-Json
        if ($msg.id -eq $targetId) { return $msg.result }
      }
    }
    return $null
  }

  function Post-AutomationUpdate([string]$baseServer, $hdrs, [string]$runId, $updateBody) {
    $json = $updateBody | ConvertTo-Json -Depth 10 -Compress
    Invoke-RestMethod -Uri "$baseServer/api/agent/automation/$runId/update" -Headers $hdrs -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 12 | Out-Null
  }

  function Install-PageActivityHook($ws) {
    $jsHook = @"
(() => {
  if (window.__pfHookInstalled) return 'ok';
  window.__pfHookInstalled = true;
  window.__pfPendingRequests = 0;
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function() {
        window.__pfPendingRequests = (window.__pfPendingRequests || 0) + 1;
        return origFetch.apply(this, arguments).finally(() => {
          window.__pfPendingRequests = Math.max(0, (window.__pfPendingRequests || 1) - 1);
        });
      };
    }
    const origSend = XMLHttpRequest && XMLHttpRequest.prototype && XMLHttpRequest.prototype.send;
    if (typeof origSend === 'function') {
      XMLHttpRequest.prototype.send = function() {
        window.__pfPendingRequests = (window.__pfPendingRequests || 0) + 1;
        this.addEventListener('loadend', () => {
          window.__pfPendingRequests = Math.max(0, (window.__pfPendingRequests || 1) - 1);
        }, { once: true });
        return origSend.apply(this, arguments);
      };
    }
  } catch {}
  return 'installed';
})()
"@
    try { $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsHook; returnByValue = $true } } catch { }
  }

  function Wait-BrowserPageReady([ref]$wsRef, [int]$cdpPort, [ref]$tabIdRef, [int]$maxWaitSec = 18) {
    $deadline = (Get-Date).AddSeconds($maxWaitSec)
    $idleStreak = 0
    $jsCheckReady = @"
(() => {
  try {
    if (document.readyState !== 'complete') return 'loading:doc';
    if (window.Sys && window.Sys.WebForms && window.Sys.WebForms.PageRequestManager) {
      const prm = window.Sys.WebForms.PageRequestManager.getInstance();
      if (prm && prm.get_isInAsyncPostBack && prm.get_isInAsyncPostBack()) return 'loading:aspnet';
    }
    if (window.jQuery && window.jQuery.active > 0) return 'loading:jq';
    if ((window.__pfPendingRequests || 0) > 0) return 'loading:net';
    const overlays = document.querySelectorAll('.loading, .loader, .spinner, .blockUI, .blockOverlay, [aria-busy="true"], #loading, #loader, #UpdateProgress1');
    for (const ov of overlays) {
      const st = window.getComputedStyle(ov);
      const r = ov.getBoundingClientRect();
      if (st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.05 && r.width > 8 && r.height > 8) {
        return 'loading:overlay';
      }
    }
    return 'ready';
  } catch (e) {
    return 'loading:err';
  }
})()
"@
    while ((Get-Date) -lt $deadline) {
      $wsCur = $wsRef.Value
      $needReattach = ($null -eq $wsCur) -or ($wsCur.State -ne [System.Net.WebSockets.WebSocketState]::Open)
      $evalState = ""
      if (-not $needReattach) {
        try {
          $res = Invoke-CdpCommand $wsCur "Runtime.evaluate" @{ expression = $jsCheckReady; returnByValue = $true }
          $evalState = if ($res -and $res.result -and $res.result.value) { [string]$res.result.value } else { "loading:eval" }
        } catch {
          $needReattach = $true
        }
      }
      if ($needReattach) {
        Start-Sleep -Milliseconds 500
        try {
          $tabs = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/list" -TimeoutSec 3
          $pageTabs = @($tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" })
          $chosen = $pageTabs | Where-Object { [string]$_.id -eq [string]$tabIdRef.Value } | Select-Object -First 1
          if (-not $chosen) { $chosen = $pageTabs | Select-Object -Last 1 }
          if ($chosen -and $chosen.webSocketDebuggerUrl) {
            try { if ($wsRef.Value) { $wsRef.Value.Dispose() } } catch { }
            $wsNew = Connect-CdpWebSocket ([string]$chosen.webSocketDebuggerUrl)
            $null = Invoke-CdpCommand $wsNew "Page.enable" @{}
            $null = Invoke-CdpCommand $wsNew "DOM.enable" @{}
            $wsRef.Value = $wsNew
            $tabIdRef.Value = [string]$chosen.id
            Install-PageActivityHook $wsNew
          }
        } catch { }
        $idleStreak = 0
        continue
      }
      if ($evalState -eq "ready") {
        Install-PageActivityHook $wsCur
        $idleStreak++
        if ($idleStreak -ge 2) { return $true }
      } else {
        $idleStreak = 0
      }
      Start-Sleep -Milliseconds 380
    }
    return $false
  }

  $activeRunStates = @{}
  $cdpProfileDir = Join-Path $InstallDir "AutomationBrowserProfile"

  $script:LearnState = @{ SessionId = ""; ScriptReady = $false }

  function Invoke-AnalyzeAutomationPage($ws, [string]$baseServer, $hdrs, [string]$goal) {
    $jsSnapshot = @"
(() => {
  const txt = (document.body && document.body.innerText ? document.body.innerText : '').toLowerCase();
  const hasPass = Boolean(document.querySelector('input[type="password"]'));
  const hasOtp = Boolean(document.querySelector('input[id*="otp" i],input[name*="otp" i],input[placeholder*="otp" i]')) || txt.includes('enter otp') || txt.includes('one time password');
  const hasCap = Boolean(document.querySelector('img[id*="captcha" i],img[src*="captcha" i],img[alt*="captcha" i],canvas[id*="captcha" i]'));
  const visInputs = Array.from(document.querySelectorAll('input,select,textarea')).filter(el => {
    const tp = (el.type || '').toLowerCase();
    if (tp === 'hidden' || tp === 'submit' || tp === 'button' || tp === 'file') return false;
    const r = el.getBoundingClientRect();
    return r.width > 12 && r.height > 10;
  }).length;
  const buildSel = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.id && !/^\d+$/.test(el.id) && el.id.length < 60) return '#' + el.id;
    const href = el.getAttribute('href');
    if (tag === 'a' && href && href !== '#' && !href.startsWith('javascript:') && href.length < 110) {
      return 'a[href="' + href.replace(/"/g, '\\"') + '"]';
    }
    if (el.name) return tag + '[name="' + el.name.replace(/"/g, '\\"') + '"]';
    return '';
  };
  const cands = [];
  const seenTxt = new Set();
  for (const el of Array.from(document.querySelectorAll('a, button, [role="button"], input[type="submit"], input[type="button"], li a'))) {
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 12) continue;
    const label = (el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 90) continue;
    const sel = buildSel(el);
    const key = label.toLowerCase() + '|' + sel;
    if (seenTxt.has(key)) continue;
    seenTxt.add(key);
    cands.push({
      selector: sel || (el.tagName.toLowerCase() + ':has-text("' + label.slice(0, 36).replace(/"/g, '') + '")'),
      text: label.slice(0, 80),
      href: (el.getAttribute('href') || '').slice(0, 140),
      tag: el.tagName.toLowerCase()
    });
    if (cands.length >= 45) break;
  }
  return JSON.stringify({
    pageUrl: location.href || '',
    pageTitle: document.title || '',
    hasPasswordInput: hasPass,
    hasOtpInput: hasOtp,
    hasCaptchaImage: hasCap,
    fieldCount: visInputs,
    clickableCandidates: cands
  });
})()
"@
    try {
      $snapRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsSnapshot; returnByValue = $true }
      $snapObj = if ($snapRes -and $snapRes.result.value) { $snapRes.result.value | ConvertFrom-Json } else { $null }
      if (-not $snapObj) { return $null }
      $aiPayload = @{
        pageUrl = $snapObj.pageUrl
        pageTitle = $snapObj.pageTitle
        goal = $goal
        hasPasswordInput = [bool]$snapObj.hasPasswordInput
        hasOtpInput = [bool]$snapObj.hasOtpInput
        hasCaptchaImage = [bool]$snapObj.hasCaptchaImage
        fieldCount = [int]$snapObj.fieldCount
        clickableCandidates = @($snapObj.clickableCandidates)
      } | ConvertTo-Json -Depth 6 -Compress
      $aiResp = Invoke-RestMethod -Uri "$baseServer/api/agent/automation/ai-analyze-page" -Headers $hdrs -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($aiPayload)) -TimeoutSec 15
      return @{
        snapshot = $snapObj
        analysis = $aiResp
      }
    } catch {
      return $null
    }
  }

  function Sync-AutomationLearnSession($learnSess, [string]$baseServer, $hdrs) {
    if (-not $learnSess -or -not $learnSess.id) {
      $script:LearnState.SessionId = ""
      $script:LearnState.ScriptReady = $false
      return
    }
    $sid = [string]$learnSess.id
    $jsRecorder = @"
(() => {
  if (window.__pfRecorderInstalled) return 'already';
  window.__pfRecorderInstalled = true;
  window.__pfLearnQueue = window.__pfLearnQueue || [];
  const labelFor = (el) => {
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.innerText) return lbl.innerText.trim();
    }
    const pLbl = el.closest('label');
    if (pLbl && pLbl.innerText) return pLbl.innerText.trim();
    const tr = el.closest('tr, .form-group, .row, div');
    if (tr) {
      const l = tr.querySelector('label, th, span, strong');
      if (l && l.innerText && l.innerText.trim().length < 90) return l.innerText.trim();
    }
    return el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Field';
  };
  const guessKey = (hint) => {
    const s = String(hint || '').toLowerCase();
    if (/father|husband|guardian|\u092a\u093f\u0924\u093e|\u092a\u0924\u093f/.test(s)) return 'father_name';
    if (/mother|\u092e\u093e\u0924\u093e/.test(s)) return 'mother_name';
    if (/aadhar|aadhaar|uid|\u0906\u0927\u093e\u0930/.test(s)) return 'aadhaar_number';
    if (/dob|birth|\u091c\u0928\u094d\u092e/.test(s)) return 'dob';
    if (/mobile|phone|\u092e\u094b\u092c\u093e\u0907\u0932/.test(s)) return 'customerPhone';
    if (/email|mail|\u0908\u092e\u0947\u0932/.test(s)) return 'email';
    if (/income|aay|\u0906\u092f/.test(s)) return 'annual_income';
    if (/caste|jati|\u091c\u093e\u0924\u093f/.test(s)) return 'casteName';
    if (/ifsc/.test(s)) return 'ifsc_code';
    if (/account|khata|\u0916\u093e\u0924\u093e/.test(s)) return 'bank_account';
    if (/pin|\u092a\u093f\u0928/.test(s)) return 'pincode';
    if (/address|addr|mohalla|village|\u092a\u0924\u093e/.test(s)) return 'address';
    if (/name|applicant|\u092a\u094d\u0930\u093e\u0930\u094d\u0925\u0940|\u0906\u0935\u0947\u0926\u0915/.test(s)) return 'customerName';
    const cleaned = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return (cleaned && cleaned.slice(0, 32)) || 'custom_field';
  };
  const buildSel = (el) => {
    if (!el || !el.tagName) return '';
    const tag = el.tagName.toLowerCase();
    if (el.id && !/^\d+$/.test(el.id) && el.id.length < 60) return '#' + el.id;
    if (el.name) return tag + '[name="' + String(el.name).replace(/"/g, '\\"') + '"]';
    const href = el.getAttribute('href');
    if (tag === 'a' && href && href !== '#' && !href.startsWith('javascript:') && href.length < 100) {
      return 'a[href="' + href.replace(/"/g, '\\"') + '"]';
    }
    const ph = el.getAttribute('placeholder');
    if (ph) return tag + '[placeholder="' + ph.replace(/"/g, '\\"') + '"]';
    const txt = (el.innerText || el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
    if (txt && txt.length <= 50) return tag + ':has-text("' + txt.replace(/"/g, '') + '")';
    return tag;
  };
  window.__pfLearnQueue.push({
    id: 'goto-' + Date.now(),
    timestamp: new Date().toISOString(),
    action: 'goto',
    pageUrl: location.href,
    pageTitle: document.title || '',
    selector: 'body',
    fallbackText: document.title || location.href
  });
  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest('a, button, input[type="submit"], input[type="button"], input[type="file"], input[type="radio"], input[type="checkbox"], [role="button"], span, li') : ev.target;
    if (!t || !t.tagName) return;
    const tag = t.tagName.toLowerCase();
    const tp = (t.type || '').toLowerCase();
    if (tag === 'input' && tp === 'file') {
      window.__pfLearnQueue.push({
        id: 'file-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        timestamp: new Date().toISOString(),
        action: 'file',
        pageUrl: location.href,
        pageTitle: document.title || '',
        selector: buildSel(t),
        label: labelFor(t),
        tagName: tag,
        inputType: 'file'
      });
      return;
    }
    if (tag === 'input' && tp !== 'submit' && tp !== 'button' && tp !== 'radio' && tp !== 'checkbox') return;
    if (tag === 'select' || tag === 'textarea') return;
    const txt = (t.innerText || t.textContent || t.value || t.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!txt && tag === 'span') return;
    window.__pfLearnQueue.push({
      id: 'clk-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
      timestamp: new Date().toISOString(),
      action: 'click',
      pageUrl: location.href,
      pageTitle: document.title || '',
      selector: buildSel(t),
      fallbackText: txt.slice(0, 80),
      label: txt.slice(0, 80),
      tagName: tag,
      inputType: tp
    });
  }, true);
  const onVal = (ev) => {
    const el = ev.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return;
    const tp = (el.type || tag).toLowerCase();
    if (tp === 'hidden' || tp === 'submit' || tp === 'button' || tp === 'file') return;
    const lbl = labelFor(el);
    const val = tp === 'checkbox' ? (el.checked ? 'true' : 'false') : (el.value || '');
    const sens = tp === 'password' || /captcha|otp|pass|pin/i.test(lbl + ' ' + (el.name || '') + ' ' + (el.id || ''));
    window.__pfLearnQueue.push({
      id: 'inp-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
      timestamp: new Date().toISOString(),
      action: tag === 'select' ? 'select' : 'input',
      pageUrl: location.href,
      pageTitle: document.title || '',
      selector: buildSel(el),
      label: lbl.slice(0, 80),
      tagName: tag,
      inputType: tp,
      sampleValue: sens ? '' : String(val).slice(0, 100),
      suggestedSourceKey: guessKey(lbl + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '')),
      isSensitive: sens
    });
  };
  document.addEventListener('change', onVal, true);
  document.addEventListener('blur', onVal, true);
  return 'installed';
})()
"@
    $ws = $null
    try {
      $startUrl = if ($learnSess.portalUrl) { [string]$learnSess.portalUrl } else { "about:blank" }
      $prefBid = if ($learnSess.browserId) { [string]$learnSess.browserId } else { "" }
      $prefBexe = if ($learnSess.browserExecutablePath) { [string]$learnSess.browserExecutablePath } else { "" }
      $tabs = Ensure-AutomationBrowser $cdpPort $InstallDir $startUrl $prefBid $prefBexe
      $targetTabs = @($tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" })
      if ($targetTabs.Count -eq 0) {
        $nt = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/new?$([uri]::EscapeDataString($startUrl))" -Method Put -TimeoutSec 4
        if ($nt) { $targetTabs = @($nt) }
      }
      if ($script:LearnState.SessionId -ne $sid) {
        $script:LearnState.SessionId = $sid
        $script:LearnState.ScriptReady = $false
        $mainTab = $targetTabs[0]
        if ($mainTab -and $mainTab.webSocketDebuggerUrl) {
          $wsFirst = Connect-CdpWebSocket ([string]$mainTab.webSocketDebuggerUrl)
          try {
            $null = Invoke-CdpCommand $wsFirst "Page.enable" @{}
            $null = Invoke-CdpCommand $wsFirst "Page.addScriptToEvaluateOnNewDocument" @{ source = $jsRecorder }
            if ($learnSess.portalUrl) {
              $null = Invoke-CdpCommand $wsFirst "Page.navigate" @{ url = [string]$learnSess.portalUrl }
              Start-Sleep -Seconds 2
            }
            $null = Invoke-CdpCommand $wsFirst "Runtime.evaluate" @{ expression = $jsRecorder }
            $script:LearnState.ScriptReady = $true
            Push-Log "INFO" "Learn Mode active - record clicks & inputs in Edge/Chrome for [$($learnSess.portalName)]."
          } finally { $wsFirst.Dispose() }
        }
        return
      }

      # Poll queue from every open non-devtools tab so target=_blank navigations are also captured
      $collected = @()
      foreach ($tb in $targetTabs) {
        if (-not $tb.webSocketDebuggerUrl) { continue }
        try {
          $ws = Connect-CdpWebSocket ([string]$tb.webSocketDebuggerUrl)
          $chk = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = "Boolean(window.__pfRecorderInstalled)"; returnByValue = $true }
          if (-not ($chk -and $chk.result.value -eq $true)) {
            $null = Invoke-CdpCommand $ws "Page.enable" @{}
            $null = Invoke-CdpCommand $ws "Page.addScriptToEvaluateOnNewDocument" @{ source = $jsRecorder }
            $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsRecorder }
          }
          $flushRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = "(() => { const q = (window.__pfLearnQueue || []).splice(0, 40); return JSON.stringify(q); })()"; returnByValue = $true }
          if ($flushRes -and $flushRes.result.value) {
            $arr = $flushRes.result.value | ConvertFrom-Json
            if ($arr) { $collected += @($arr) }
          }
        } catch { } finally { if ($ws) { try { $ws.Dispose() } catch { } $ws = $null } }
      }
      if ($collected.Count -gt 0) {
        $evBody = @{ sessionId = $sid; events = @($collected) } | ConvertTo-Json -Depth 8 -Compress
        Invoke-RestMethod -Uri "$baseServer/api/agent/automation/learn-events" -Headers $hdrs -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($evBody)) -TimeoutSec 10 | Out-Null
      }
    } catch { }
  }

  function Inspect-AutomationBrowserPage($inspReq, [string]$baseServer, $hdrs) {
    if (-not $inspReq -or -not $inspReq.requestId) { return }
    $reqId = [string]$inspReq.requestId
    $ws = $null
    try {
      $fallbackUrl = if ($inspReq.targetUrl) { [string]$inspReq.targetUrl } else { "about:blank" }
      $tabs = Ensure-AutomationBrowser $cdpPort $InstallDir $fallbackUrl "" ""
      $targetTab = $tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" } | Select-Object -First 1
      if (-not $targetTab) {
        $targetTab = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/new?$([uri]::EscapeDataString($fallbackUrl))" -Method Put -TimeoutSec 4
      }
      if (-not $targetTab -or -not $targetTab.webSocketDebuggerUrl) { throw "Browser CDP debugger socket unavailable." }
      $ws = Connect-CdpWebSocket ([string]$targetTab.webSocketDebuggerUrl)
      $null = Invoke-CdpCommand $ws "Page.enable" @{}

      $curUrl = [string]$targetTab.url
      $shouldNav = $false
      if ($inspReq.targetUrl) {
        if ($inspReq.forceNavigate -eq $true -and $curUrl -ne [string]$inspReq.targetUrl) { $shouldNav = $true }
        elseif ($curUrl -eq "about:blank" -or $curUrl -like "chrome://*" -or $curUrl -like "edge://*") { $shouldNav = $true }
      }
      if ($shouldNav) {
        $null = Invoke-CdpCommand $ws "Page.navigate" @{ url = [string]$inspReq.targetUrl }
        Start-Sleep -Seconds 3
      }

      $aiPage = Invoke-AnalyzeAutomationPage $ws $baseServer $hdrs "Find login gateway or form fields"

      $jsInspect = @"
(() => {
  const labelFor = (el) => {
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.innerText) return lbl.innerText.trim();
    }
    const parentLbl = el.closest('label');
    if (parentLbl && parentLbl.innerText) return parentLbl.innerText.trim();
    const tr = el.closest('tr, .form-group, .row, div');
    if (tr) {
      const l = tr.querySelector('label, th, span, strong');
      if (l && l.innerText && l.innerText.trim().length < 90) return l.innerText.trim();
    }
    return el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Field';
  };
  const guessKey = (hint) => {
    const s = String(hint || '').toLowerCase();
    if (/father|husband|guardian|\u092a\u093f\u0924\u093e|\u092a\u0924\u093f/.test(s)) return 'father_name';
    if (/mother|\u092e\u093e\u0924\u093e/.test(s)) return 'mother_name';
    if (/aadhar|aadhaar|uid|\u0906\u0927\u093e\u0930/.test(s)) return 'aadhaar_number';
    if (/dob|birth|\u091c\u0928\u094d\u092e/.test(s)) return 'dob';
    if (/mobile|phone|\u092e\u094b\u092c\u093e\u0907\u0932/.test(s)) return 'customerPhone';
    if (/email|mail|\u0908\u092e\u0947\u0932/.test(s)) return 'email';
    if (/income|aay|\u0906\u092f/.test(s)) return 'annual_income';
    if (/caste|jati|\u091c\u093e\u0924\u093f/.test(s)) return 'casteName';
    if (/ifsc/.test(s)) return 'ifsc_code';
    if (/account|khata|\u0916\u093e\u0924\u093e/.test(s)) return 'bank_account';
    if (/pin|\u092a\u093f\u0928/.test(s)) return 'pincode';
    if (/address|addr|mohalla|village|\u092a\u0924\u093e/.test(s)) return 'address';
    if (/tehsil|\u0924\u0939\u0938\u0940\u0932/.test(s)) return 'tehsil';
    if (/district|\u091c\u093f\u0932\u093e/.test(s)) return 'district';
    if (/first/.test(s)) return 'first_name';
    if (/school|college|inst|\u0938\u0902\u0938\u094d\u0925\u093e\u0928/.test(s)) return 'instituteName';
    if (/roll/.test(s)) return 'roll_number';
    if (/name|applicant|\u092a\u094d\u0930\u093e\u0930\u094d\u0925\u0940|\u0906\u0935\u0947\u0926\u0915/.test(s)) return 'customerName';
    const cleaned = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return (cleaned && cleaned.slice(0, 32)) || 'custom_field';
  };
  const buildSel = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.id && !/^\d+$/.test(el.id) && el.id.length < 60) return '#' + el.id;
    if (el.name) return tag + '[name="' + el.name.replace(/"/g, '\\"') + '"]';
    const cls = el.getAttribute('placeholder');
    if (cls) return tag + '[placeholder="' + cls.replace(/"/g, '\\"') + '"]';
    return '';
  };
  const inputs = Array.from(document.querySelectorAll('input, select, textarea')).filter(el => {
    const tp = (el.type || '').toLowerCase();
    if (tp === 'hidden' || tp === 'submit' || tp === 'button' || tp === 'reset' || tp === 'file') return false;
    const r = el.getBoundingClientRect();
    return r.width > 12 && r.height > 10;
  });
  const fields = [];
  const seen = new Set();
  for (const el of inputs.slice(0, 70)) {
    const sel = buildSel(el);
    if (!sel || seen.has(sel)) continue;
    seen.add(sel);
    const lbl = labelFor(el).replace(/\s+/g, ' ').slice(0, 90);
    const tpLow = (el.type || el.tagName).toLowerCase();
    const selOpts = el.tagName.toLowerCase() === 'select'
      ? Array.from(el.options || []).map(o => (o.text || o.value || '').trim()).filter(x => x && !/^--?select/i.test(x)).slice(0, 60)
      : [];
    const waitsFlag = (
      el.tagName.toLowerCase() === 'select' ||
      tpLow === 'radio' ||
      tpLow === 'checkbox' ||
      el.hasAttribute('onchange') ||
      /state|district|janpad|tehsil|taluka|block|village|panchayat|category|scheme|sub|bank|branch|year|class/i.test(lbl + ' ' + (el.name || '') + ' ' + (el.id || ''))
    );
    fields.push({
      tagName: el.tagName.toLowerCase(),
      inputType: tpLow,
      label: lbl,
      selector: sel,
      nameAttr: el.name || '',
      idAttr: el.id || '',
      placeholder: el.placeholder || '',
      options: selOpts,
      suggestedSourceKey: guessKey(lbl + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '')),
      waitsForLoad: waitsFlag
    });
  }
  const capImg = document.querySelector('img[id*="captcha" i],img[src*="captcha" i],img[alt*="captcha" i],canvas[id*="captcha" i]');
  const subBtn = document.querySelector('button[type="submit"],input[type="submit"]');
  const files = Array.from(document.querySelectorAll('input[type="file"]')).map(el => buildSel(el)).filter(Boolean);
  return JSON.stringify({
    pageTitle: document.title || 'Portal Form',
    pageUrl: location.href || '',
    fields,
    detectedCaptchaSelector: capImg ? (capImg.id ? '#' + capImg.id : 'img[src*="captcha" i]') : '',
    detectedSubmitSelector: subBtn ? (subBtn.id ? '#' + subBtn.id : 'button[type="submit"], input[type="submit"]') : '',
    detectedFileSelectors: files.slice(0, 8)
  });
})()
"@
      $scanRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsInspect; returnByValue = $true }
      $parsed = if ($scanRes.result.value) { $scanRes.result.value | ConvertFrom-Json } else { $null }
      if ($parsed) {
        $aiInf = if ($aiPage -and $aiPage.analysis) { $aiPage.analysis } else { $null }
        $inspBody = @{
          requestId = $reqId
          pageTitle = $parsed.pageTitle
          pageUrl = $parsed.pageUrl
          fields = @($parsed.fields)
          detectedGatewaySelector = if ($aiInf -and $aiInf.recommendedAction -eq "click_gateway") { [string]$aiInf.recommendedSelector } else { "" }
          detectedGatewayLabel = if ($aiInf -and $aiInf.recommendedAction -eq "click_gateway") { [string]$aiInf.recommendedText } else { "" }
          detectedLoginPage = ($aiInf -and $aiInf.pageKind -eq "login_page")
          detectedCaptchaSelector = $parsed.detectedCaptchaSelector
          detectedSubmitSelector = $parsed.detectedSubmitSelector
          detectedFileSelectors = @($parsed.detectedFileSelectors)
          aiSummary = if ($aiInf -and $aiInf.reason) { [string]$aiInf.reason } else { "" }
        } | ConvertTo-Json -Depth 6 -Compress
        Invoke-RestMethod -Uri "$baseServer/api/agent/automation/inspect-result" -Headers $hdrs -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($inspBody)) -TimeoutSec 12 | Out-Null
        Push-Log "OK" "Scanned $(@($parsed.fields).Count) live form field(s) from [$($parsed.pageTitle)]"
      }
    } catch {
      Push-Log "ERR" "Live Browser Scan failed: $($_.Exception.Message)"
    } finally {
      if ($ws) { try { $ws.Dispose() } catch { } }
    }
  }

  function Process-AutomationRun($entry, [string]$baseServer, $hdrs) {
    $run = if ($entry -and $entry.run) { $entry.run } else { $entry }
    $tpl = if ($entry -and $entry.template) { $entry.template } else { $run.templateSnapshot }
    if (-not $run -or -not $tpl) { return }
    $runId = [string]$run.id
    $st = [string]$run.status
    $authMode = if ($tpl.authMode) { [string]$tpl.authMode } else { "login_captcha_otp" }
    $targetUrl = if ($tpl.portalUrl) { [string]$tpl.portalUrl } elseif ($tpl.loginUrl) { [string]$tpl.loginUrl } else { [string]$run.portalUrl }
    if (-not $runId -or -not $targetUrl) { return }

    if (-not $activeRunStates.ContainsKey($runId)) {
      $activeRunStates[$runId] = @{ LastStage = ""; WsUrl = ""; LoginAttempted = $false; AutoCaptchaTries = 0; OtpChecked = $false; FilledDone = $false }
    }
    $state = $activeRunStates[$runId]

    $jsSafePickHelper = @"
const pick = (sel) => {
  if (!sel) return null;
  for (const rawPart of String(sel).split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    const hasTextMatch = part.match(/^(.*):has-text\(["']([^"']+)["']\)$/i);
    if (hasTextMatch) {
      const baseTag = (hasTextMatch[1] || '*').trim() || '*';
      const needle = hasTextMatch[2].toLowerCase();
      try {
        const hit = Array.from(document.querySelectorAll(baseTag)).find(el => (el.innerText || el.textContent || el.value || '').toLowerCase().includes(needle));
        if (hit) return hit;
      } catch {}
      continue;
    }
    try {
      const el = document.querySelector(part);
      if (el) return el;
    } catch {}
  }
  return null;
};
const setNativeVal = (el, v) => {
  if (!el) return false;
  const str = String(v ?? '');
  el.focus();
  const proto = el.tagName === 'TEXTAREA'
    ? window.HTMLTextAreaElement?.prototype
    : el.tagName === 'SELECT'
    ? window.HTMLSelectElement?.prototype
    : window.HTMLInputElement?.prototype;
  const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
  if (desc && typeof desc.set === 'function') {
    desc.set.call(el, str);
  } else {
    el.value = str;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
  return true;
};
"@

    $ws = $null
    try {
      $runBrowserId = if ($run.browserId) { [string]$run.browserId } elseif ($tpl.preferredBrowserId) { [string]$tpl.preferredBrowserId } else { "" }
      $runBrowserExe = if ($run.browserExecutablePath) { [string]$run.browserExecutablePath } else { "" }
      $tabs = Ensure-AutomationBrowser $cdpPort $InstallDir $targetUrl $runBrowserId $runBrowserExe
      $targetTab = $tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" } | Select-Object -First 1
      if (-not $targetTab) {
        $targetTab = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/new?$([uri]::EscapeDataString($targetUrl))" -Method Put -TimeoutSec 4
      }
      if (-not $targetTab -or -not $targetTab.webSocketDebuggerUrl) { throw "Browser CDP debugger socket unavailable." }
      $curTabId = [string]$targetTab.id
      $ws = Connect-CdpWebSocket ([string]$targetTab.webSocketDebuggerUrl)
      $null = Invoke-CdpCommand $ws "Page.enable" @{}
      $null = Invoke-CdpCommand $ws "DOM.enable" @{}
      Install-PageActivityHook $ws

      $jsGwSel = ([string]$tpl.loginGatewaySelector) | ConvertTo-Json -Compress
      $jsGwKws = (@($tpl.loginGatewayKeywords) | ConvertTo-Json -Compress)
      $jsUserSel = ([string]$tpl.usernameSelector) | ConvertTo-Json -Compress
      $jsPassSel = ([string]$tpl.passwordSelector) | ConvertTo-Json -Compress
      $jsCapSel = ([string]$tpl.captchaSelector) | ConvertTo-Json -Compress
      $jsLoginBtnSel = ([string]$tpl.loginSubmitSelector) | ConvertTo-Json -Compress
      $jsSubmitBtnSel = ([string]$tpl.submitButtonSelector) | ConvertTo-Json -Compress
      $jsUserVal = if ($authMode -eq "otp_only" -and -not $tpl.portalUsername) { ([string]$run.customerPhone) | ConvertTo-Json -Compress } else { ([string]$tpl.portalUsername) | ConvertTo-Json -Compress }
      $jsPassVal = ([string]$tpl.portalPassword) | ConvertTo-Json -Compress

      # Stage 1: Open Link -> Analyze Page -> Click Login Gateway if needed -> Login + Auto-Solve CAPTCHA
      if ($st -eq "queued_for_pc" -or ($st -in @("opening_portal", "analyzing_page") -and -not $state.LoginAttempted)) {
        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "opening_portal"
          statusMessage = "Opening portal URL in Edge/Chrome via PrintFlow PC Automation..."
          logMessage = "Opening URL ($targetUrl) [$authMode]..."
          logLevel = "info"
        }
        $curTabUrl = [string]$targetTab.url
        if ($authMode -ne "direct_form" -or $curTabUrl -eq "about:blank" -or $curTabUrl -like "chrome://*" -or $curTabUrl -like "edge://*") {
          $null = Invoke-CdpCommand $ws "Page.navigate" @{ url = $targetUrl }
          Start-Sleep -Seconds 3
        }

        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "analyzing_page"
          statusMessage = "Analyzing page to locate Login Gateway / Login Form / Target Fields..."
          logMessage = "Analyzing landing page structure & gateway buttons..."
          logLevel = "info"
        }

        $aiCheck = Invoke-AnalyzeAutomationPage $ws $baseServer $hdrs ("Find Login Gateway or Login Form for " + [string]$tpl.name)
        $snap = if ($aiCheck) { $aiCheck.snapshot } else { $null }
        $analysis = if ($aiCheck) { $aiCheck.analysis } else { $null }

        if ($authMode -ne "direct_form" -and (-not $snap -or (-not $snap.hasPasswordInput -and -not $snap.hasOtpInput))) {
          # Click Login Gateway (learned/configured selector -> gateway keywords -> AI recommended selector)
          $aiRecSel = if ($analysis -and $analysis.recommendedAction -eq "click_gateway") { [string]$analysis.recommendedSelector } else { "" }
          $jsAiRecSel = $aiRecSel | ConvertTo-Json -Compress
          $jsClickGw = @"
(() => {
  $jsSafePickHelper
  const aiEl = $jsAiRecSel ? pick($jsAiRecSel) : null;
  const cfgEl = $jsGwSel ? pick($jsGwSel) : null;
  let kwEl = null;
  const kws = ($jsGwKws || []).map(k => String(k || '').toLowerCase()).filter(Boolean);
  if (kws.length > 0) {
    const els = Array.from(document.querySelectorAll('a,button,[role="button"],li a,span'));
    for (const kw of kws) {
      kwEl = els.find(e => (e.innerText || e.textContent || '').toLowerCase().includes(kw));
      if (kwEl) break;
    }
  }
  const hit = cfgEl || kwEl || aiEl;
  if (!hit) return '';
  const lbl = (hit.innerText || hit.textContent || hit.value || 'Login Gateway').replace(/\s+/g, ' ').trim().slice(0, 80);
  const href = hit.tagName === 'A' ? hit.getAttribute('href') : '';
  const tgt = hit.tagName === 'A' ? hit.getAttribute('target') : '';
  if (tgt === '_blank' && href && !href.startsWith('#') && !href.startsWith('javascript:')) {
    location.href = href;
  } else {
    hit.click();
  }
  return lbl;
})()
"@
          $gwClickRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsClickGw; returnByValue = $true }
          $clickedGwLbl = if ($gwClickRes -and $gwClickRes.result.value) { [string]$gwClickRes.result.value } else { "" }
          if ($clickedGwLbl) {
            Post-AutomationUpdate $baseServer $hdrs $runId @{
              status = "analyzing_page"
              statusMessage = "Clicked Login Gateway [$clickedGwLbl] - waiting for login screen..."
              analyzedGatewayInfo = "Gateway: $clickedGwLbl"
              logMessage = "Page Analyzer clicked Login Gateway: [$clickedGwLbl]"
              logLevel = "ok"
            }
            Start-Sleep -Seconds 3
            # Re-attach in case a popup/new tab became active
            $freshTabs = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/list" -TimeoutSec 3
            $latestTab = $freshTabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" } | Select-Object -Last 1
            if ($latestTab -and $latestTab.webSocketDebuggerUrl -and ([string]$latestTab.id -ne $curTabId)) {
              $ws.Dispose()
              $curTabId = [string]$latestTab.id
              $ws = Connect-CdpWebSocket ([string]$latestTab.webSocketDebuggerUrl)
              $null = Invoke-CdpCommand $ws "Page.enable" @{}
              $null = Invoke-CdpCommand $ws "DOM.enable" @{}
              Install-PageActivityHook $ws
            }
          }
        }

        $state.LoginAttempted = $true

        if ($authMode -eq "direct_form") {
          $st = "filling_fields"
        } else {
          Post-AutomationUpdate $baseServer $hdrs $runId @{
            status = "filling_login"
            statusMessage = "Filling Portal Login ID & Password..."
            logMessage = "Entering Admin Portal ID / Password..."
            logLevel = "info"
          }
          $jsLoginFill = @"
(() => {
  $jsSafePickHelper
  const u = pick($jsUserSel) || document.querySelector('input[type="text"][name*="user" i],input[id*="user" i],input[name*="login" i],input[name*="mobile" i]');
  const p = pick($jsPassSel) || document.querySelector('input[type="password"]');
  const okU = $jsUserVal ? setNativeVal(u, $jsUserVal) : false;
  const okP = $jsPassVal ? setNativeVal(p, $jsPassVal) : false;
  const capImg = pick($jsCapSel) || document.querySelector('img[id*="captcha" i],img[src*="captcha" i],img[alt*="captcha" i],canvas[id*="captcha" i]');
  let rect = null;
  if (capImg) {
    const r = capImg.getBoundingClientRect();
    if (r.width > 10 && r.height > 10) rect = { x: r.left, y: r.top, width: r.width, height: r.height, scale: window.devicePixelRatio || 1 };
  }
  return JSON.stringify({ okU, okP, hasLoginInputs: Boolean(u || p), hasCaptcha: Boolean(capImg), rect });
})()
"@
          $evalRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsLoginFill; returnByValue = $true }
          $parsedLogin = if ($evalRes.result.value) { $evalRes.result.value | ConvertFrom-Json } else { $null }

          if ($parsedLogin -and $parsedLogin.hasCaptcha) {
            $shotParams = @{ format = "png" }
            if ($parsedLogin.rect) {
              $shotParams.clip = @{
                x = [double]$parsedLogin.rect.x
                y = [double]$parsedLogin.rect.y
                width = [double]$parsedLogin.rect.width
                height = [double]$parsedLogin.rect.height
                scale = 1
              }
            }
            $shot = Invoke-CdpCommand $ws "Page.captureScreenshot" $shotParams
            $capDataUrl = if ($shot -and $shot.data) { "data:image/png;base64,$($shot.data)" } else { "" }

            $allowAiCap = ($tpl.autoSolveCaptcha -ne $false) -and ($state.AutoCaptchaTries -lt 2) -and (-not [string]::IsNullOrEmpty($capDataUrl))
            $aiSolvedCode = ""
            if ($allowAiCap) {
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "solving_captcha"
                statusMessage = "AI Vision reading CAPTCHA automatically..."
                captchaPreviewBase64 = $capDataUrl
                logMessage = "CAPTCHA detected - attempting automatic AI Vision solve..."
                logLevel = "info"
              }
              try {
                $capBody = @{ runId = $runId; imageBase64 = $capDataUrl } | ConvertTo-Json -Compress
                $capResp = Invoke-RestMethod -Uri "$baseServer/api/agent/automation/solve-captcha" -Headers $hdrs -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($capBody)) -TimeoutSec 22
                if ($capResp -and $capResp.solved -eq $true -and $capResp.text) {
                  $aiSolvedCode = ([string]$capResp.text).Trim()
                  $state.AutoCaptchaTries = [int]$state.AutoCaptchaTries + 1
                }
              } catch { }
            }

            if ($aiSolvedCode) {
              $jsAiCapVal = $aiSolvedCode | ConvertTo-Json -Compress
              $jsAutoCapSubmit = @"
(() => {
  $jsSafePickHelper
  const capCand = pick($jsCapSel);
  const c = (capCand && capCand.tagName === 'INPUT') ? capCand : document.querySelector('input[id*="captcha" i],input[name*="captcha" i],input[placeholder*="captcha" i]');
  if (c) setNativeVal(c, $jsAiCapVal);
  const b = pick($jsLoginBtnSel) || document.querySelector('button[type="submit"],input[type="submit"]');
  if (b) { b.click(); return true; }
  return false;
})()
"@
              $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsAutoCapSubmit }
              Start-Sleep -Seconds 3
              # Check if login page STILL shows password input (login rejected / wrong captcha) -> fall back to manual CAPTCHA prompt
              $postCapChk = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = 'Boolean(document.querySelector(''input[type="password"]''))'; returnByValue = $true }
              if ($postCapChk -and $postCapChk.result.value -eq $true) {
                # Capture fresh captcha screenshot for manual Admin review
                $freshShot = Invoke-CdpCommand $ws "Page.captureScreenshot" $shotParams
                $freshDataUrl = if ($freshShot -and $freshShot.data) { "data:image/png;base64,$($freshShot.data)" } else { $capDataUrl }
                Post-AutomationUpdate $baseServer $hdrs $runId @{
                  status = "waiting_captcha"
                  statusMessage = "AI CAPTCHA attempt ($aiSolvedCode) did not advance login - please read CAPTCHA & submit manually."
                  captchaPreviewBase64 = $freshDataUrl
                  logMessage = "AI CAPTCHA [$aiSolvedCode] paused for Main Admin verification."
                  logLevel = "warn"
                }
                return
              }
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "selecting_service"
                statusMessage = "AI solved CAPTCHA [$aiSolvedCode] & logged in!"
                logMessage = "Auto-solved CAPTCHA [$aiSolvedCode] -> Login submitted!"
                logLevel = "ok"
              }
              $st = "selecting_service"
            } else {
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "waiting_captcha"
                statusMessage = "CAPTCHA captured - waiting for Main Admin to read & submit CAPTCHA."
                captchaPreviewBase64 = $capDataUrl
                logMessage = "CAPTCHA captured! Waiting for Main Admin to read & submit CAPTCHA."
                logLevel = "warn"
              }
              Push-Log "INFO" "Automation [$($run.runCode)] paused for Admin CAPTCHA input."
              return
            }
          } else {
            $jsClickLogin = @"
(() => {
  $jsSafePickHelper
  const b = pick($jsLoginBtnSel) || document.querySelector('button[type="submit"],input[type="submit"]');
  if (b) { b.click(); return true; }
  return false;
})()
"@
            $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsClickLogin }
            Start-Sleep -Seconds 3
            $jsOtpKws1 = (@($tpl.otpPromptKeywords) | ConvertTo-Json -Compress)
            $jsCheckOtp1 = @"
(() => {
  const txt = (document.body?.innerText || '').toLowerCase();
  const otpIn = document.querySelector('input[id*="otp" i],input[name*="otp" i],input[placeholder*="otp" i]');
  const kws = ($jsOtpKws1 || []).map(k => String(k || '').toLowerCase()).filter(Boolean);
  return Boolean(otpIn || kws.some(k => txt.includes(k)) || txt.includes('enter otp'));
})()
"@
            $otpEval1 = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsCheckOtp1; returnByValue = $true }
            if ($authMode -eq "otp_only" -or ($otpEval1 -and $otpEval1.result.value -eq $true)) {
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "waiting_otp"
                statusMessage = "OTP verification active - waiting for Main Admin to enter OTP."
                logMessage = "OTP verification prompt detected. Waiting for Main Admin OTP."
                logLevel = "warn"
              }
              Push-Log "INFO" "Automation [$($run.runCode)] waiting for Admin OTP."
              return
            }
            $st = "selecting_service"
          }
        }
      }

      # Stage 2: Admin manually submitted CAPTCHA -> inject into portal & click Login
      if ($st -eq "waiting_captcha" -and -not [string]::IsNullOrWhiteSpace([string]$run.captchaInput)) {
        $jsCapVal = (([string]$run.captchaInput).Trim()) | ConvertTo-Json -Compress
        $jsOtpKws = (@($tpl.otpPromptKeywords) | ConvertTo-Json -Compress)
        $jsSubmitCap = @"
(() => {
  $jsSafePickHelper
  const capCand = pick($jsCapSel);
  const c = (capCand && capCand.tagName === 'INPUT') ? capCand : document.querySelector('input[id*="captcha" i],input[name*="captcha" i],input[placeholder*="captcha" i]');
  if (c) setNativeVal(c, $jsCapVal);
  const b = pick($jsLoginBtnSel) || document.querySelector('button[type="submit"],input[type="submit"]');
  if (b) { b.click(); return true; }
  return false;
})()
"@
        $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsSubmitCap }
        Start-Sleep -Seconds 3
        $jsCheckOtp = @"
(() => {
  const txt = (document.body?.innerText || '').toLowerCase();
  const otpIn = document.querySelector('input[id*="otp" i],input[name*="otp" i],input[placeholder*="otp" i]');
  const kws = ($jsOtpKws || []).map(k => String(k || '').toLowerCase()).filter(Boolean);
  const hasKw = kws.some(k => txt.includes(k));
  return Boolean(otpIn || hasKw || txt.includes('enter otp') || txt.includes('one time password'));
})()
"@
        $otpEval = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsCheckOtp; returnByValue = $true }
        if ($otpEval -and $otpEval.result.value -eq $true) {
          Post-AutomationUpdate $baseServer $hdrs $runId @{
            status = "waiting_otp"
            statusMessage = "OTP verification detected on portal - waiting for Main Admin to enter OTP."
            logMessage = "OTP verification detected on portal. Waiting for Main Admin OTP."
            logLevel = "warn"
          }
          Push-Log "INFO" "Automation [$($run.runCode)] waiting for Admin OTP."
          return
        } else {
          $st = "selecting_service"
        }
      }

      # Stage 3: Admin entered OTP -> inject OTP & verify
      if ($st -eq "waiting_otp" -and -not [string]::IsNullOrWhiteSpace([string]$run.otpInput)) {
        $jsOtpVal = (([string]$run.otpInput).Trim()) | ConvertTo-Json -Compress
        $jsSubmitOtp = @"
(() => {
  $jsSafePickHelper
  const o = document.querySelector('input[id*="otp" i],input[name*="otp" i],input[placeholder*="otp" i]');
  if (o) setNativeVal(o, $jsOtpVal);
  const b = document.querySelector('button[type="submit"],input[type="submit"],button[id*="verify" i]');
  if (b) { b.click(); return true; }
  return false;
})()
"@
        $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsSubmitOtp }
        Start-Sleep -Seconds 3
        $st = "selecting_service"
      }

      # Stage 4: Replay Learned Steps + Service Selection + Sequential Wait-Aware Form Fill + Multi-File Staging + Live Verification
      if ($st -eq "filling_fields" -and -not $run.verificationReport) {
        $state.FilledDone = $false
      }
      if (($st -in @("filling_login", "selecting_service", "playing_learned_steps", "filling_fields")) -and -not $state.FilledDone) {
        if (-not $state.HasReachedFormOnce) {
          $navSteps = @($tpl.learnedSteps | Where-Object { $_ -and $_.stage -ne "gateway" -and $_.action -eq "click" -and $_.selector })
          if ($navSteps.Count -gt 0) {
            Post-AutomationUpdate $baseServer $hdrs $runId @{
              status = "playing_learned_steps"
              statusMessage = "Replaying $($navSteps.Count) learned navigation step(s)..."
              logMessage = "Replaying $($navSteps.Count) learned portal click step(s)..."
              logLevel = "info"
            }
            foreach ($lStep in $navSteps) {
              $jsLSel = ([string]$lStep.selector) | ConvertTo-Json -Compress
              $jsLFb = ([string]$lStep.fallbackText) | ConvertTo-Json -Compress
              $jsRunStep = @"
(() => {
  $jsSafePickHelper
  let el = pick($jsLSel);
  if (!el && $jsLFb) {
    const low = String($jsLFb).toLowerCase();
    el = Array.from(document.querySelectorAll('a,button,span,li,[role="button"]')).find(e => (e.innerText || e.textContent || '').toLowerCase().includes(low));
  }
  if (el) { el.click(); return true; }
  return false;
})()
"@
              $srHit = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsRunStep; returnByValue = $true }
              if ($srHit -and $srHit.result.value -eq $true) {
                Start-Sleep -Milliseconds 600
                $null = Wait-BrowserPageReady ([ref]$ws) $cdpPort ([ref]$curTabId) 14
              }
            }
          }

          if ($tpl.serviceSelectKeywords -and @($tpl.serviceSelectKeywords).Count -gt 0) {
            Post-AutomationUpdate $baseServer $hdrs $runId @{
              status = "selecting_service"
              statusMessage = "Matching target service link on portal..."
              logMessage = "Matching target service link on portal..."
              logLevel = "info"
            }
            $kwsJson = (@($tpl.serviceSelectKeywords) | ConvertTo-Json -Compress)
            $jsSelectSvc = @"
(() => {
  const kws = $kwsJson || [];
  const links = Array.from(document.querySelectorAll('a,button,span,li'));
  for (const kw of kws) {
    const low = String(kw || '').toLowerCase();
    if (!low) continue;
    const hit = links.find(el => (el.innerText || el.textContent || '').toLowerCase().includes(low));
    if (hit) { hit.click(); return hit.innerText || low; }
  }
  return '';
})()
"@
            $svcRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsSelectSvc; returnByValue = $true }
            if ($svcRes -and $svcRes.result.value) {
              Start-Sleep -Milliseconds 600
              $null = Wait-BrowserPageReady ([ref]$ws) $cdpPort ([ref]$curTabId) 14
            }
          }

          # Fallback: If still on dashboard with <3 form inputs, let AI Page Analyzer locate the target service link
          $svcCheck = Invoke-AnalyzeAutomationPage $ws $baseServer $hdrs ("Open target application form for service: " + [string]$tpl.name)
          if ($svcCheck -and $svcCheck.snapshot.fieldCount -lt 3 -and $svcCheck.analysis.recommendedAction -eq "click_service" -and $svcCheck.analysis.recommendedSelector) {
            $jsSvcAiSel = ([string]$svcCheck.analysis.recommendedSelector) | ConvertTo-Json -Compress
            $jsClickAiSvc = @"
(() => {
  $jsSafePickHelper
  const el = pick($jsSvcAiSel);
  if (el) { el.click(); return true; }
  return false;
})()
"@
            $aiSvcHit = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsClickAiSvc; returnByValue = $true }
            if ($aiSvcHit -and $aiSvcHit.result.value -eq $true) {
              Start-Sleep -Milliseconds 600
              $null = Wait-BrowserPageReady ([ref]$ws) $cdpPort ([ref]$curTabId) 14
            }
          }
          $state.HasReachedFormOnce = $true
        }

        $null = Wait-BrowserPageReady ([ref]$ws) $cdpPort ([ref]$curTabId) 14

        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "filling_fields"
          statusMessage = "Auto-filling fields sequentially & waiting for dependent reloads..."
          logMessage = "Sequential fill started (waits cleanly after dropdowns/reloads)..."
          logLevel = "info"
        }

        $prepMap = @{}
        if ($run.preparedData) {
          foreach ($prop in $run.preparedData.PSObject.Properties) {
            $prepMap[[string]$prop.Name] = [string]$prop.Value
          }
        }

        $jsFieldHelper = @"
  $jsSafePickHelper
  const visibleControls = () => Array.from(document.querySelectorAll('input, select, textarea')).filter(el => {
    const tp = (el.type || '').toLowerCase();
    if (tp === 'hidden' || tp === 'submit' || tp === 'button' || tp === 'file') return false;
    const r = el.getBoundingClientRect();
    return r.width > 6 && r.height > 6;
  });
  const labelTextFor = (el) => {
    let txt = '';
    if (el.id) {
      try {
        const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (l) txt += ' ' + (l.innerText || '');
      } catch {}
    }
    const p = el.closest('tr, .form-group, .row, div');
    if (p) {
      const pl = p.querySelector('label, th, span');
      if (pl && (pl.innerText || '').length < 90) txt += ' ' + pl.innerText;
    }
    return (txt + ' ' + (el.placeholder || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
  };
  const heuristicPick = (portalLabel, sourceKey) => {
    const tokens = String((portalLabel || '') + ' ' + (sourceKey || '')).toLowerCase().split(/[\s\/,_()-]+/).filter(t => t.length >= 3);
    for (const el of visibleControls()) {
      const haystack = labelTextFor(el);
      if (tokens.some(tk => haystack.includes(tk))) return el;
    }
    return null;
  };
"@

        $expectedEntries = @()
        $filledN = 0
        $appliedSimpleList = @()

        foreach ($m in @($tpl.fieldMappings)) {
          if (-not $m) { continue }
          $sKey = [string]$m.sourceKey
          $val = ""
          if ($sKey -eq "customerName") { $val = [string]($prepMap["customerName"]) }
          elseif ($sKey -eq "customerPhone") { $val = [string]($prepMap["customerPhone"]) }
          elseif ($prepMap.ContainsKey($sKey)) { $val = [string]($prepMap[$sKey]) }
          if ([string]::IsNullOrWhiteSpace($val) -and $m.staticValue) { $val = [string]$m.staticValue }
          if ([string]::IsNullOrWhiteSpace($val)) { continue }

          $lblText = if ($m.portalLabel) { [string]$m.portalLabel } else { $sKey }
          $selText = if ($m.portalSelector) { [string]$m.portalSelector } elseif ($m.selector) { [string]$m.selector } else { "" }
          $expectedEntries += @{ label = $lblText; sourceKey = $sKey; selector = $selText; expected = $val; fieldType = [string]$m.fieldType }

          $jsSel = $selText | ConvertTo-Json -Compress
          $jsLbl = $lblText | ConvertTo-Json -Compress
          $jsKey = $sKey | ConvertTo-Json -Compress
          $jsVal = $val | ConvertTo-Json -Compress

          # For SELECT dropdowns, briefly wait if options are still being populated by an earlier parent dropdown
          if ($m.fieldType -eq "select") {
            $optWaitDeadline = (Get-Date).AddSeconds(6)
            while ((Get-Date) -lt $optWaitDeadline) {
              $jsOptCnt = @"
(() => {
  $jsFieldHelper
  const el = pick($jsSel) || heuristicPick($jsLbl, $jsKey);
  if (!el || el.tagName !== 'SELECT') return 99;
  return (el.options || []).length;
})()
"@
              try {
                $cntRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsOptCnt; returnByValue = $true }
                if ($cntRes -and [int]$cntRes.result.value -gt 1) { break }
              } catch { break }
              Start-Sleep -Milliseconds 400
            }
          }

          $jsFillOne = @"
(() => {
  $jsFieldHelper
  const el = pick($jsSel) || heuristicPick($jsLbl, $jsKey);
  if (!el) return JSON.stringify({ filled: false, tagName: '', triggeredWait: false });
  const val = String($jsVal ?? '');
  const tag = el.tagName.toUpperCase();
  const hasChangeHook = el.hasAttribute('onchange') || /dopostback/i.test(el.getAttribute('onchange') || '');
  let ok = false;
  if (tag === 'SELECT') {
    const low = val.trim().toLowerCase();
    const opt = Array.from(el.options || []).find(o => String(o.value).trim().toLowerCase() === low || String(o.text || '').trim().toLowerCase() === low)
      || Array.from(el.options || []).find(o => String(o.text || '').toLowerCase().includes(low));
    if (opt) {
      ok = setNativeVal(el, opt.value);
    }
  } else if (el.type === 'checkbox') {
    const want = /^(true|1|yes|on|checked)$/i.test(val.trim());
    if (el.checked !== want) el.click();
    ok = true;
  } else if (el.type === 'radio') {
    const low = val.trim().toLowerCase();
    const radios = el.name ? Array.from(document.querySelectorAll('input[type="radio"][name="' + String(el.name).replace(/"/g, '\\"') + '"]')) : [el];
    for (const rd of radios) {
      const rTxt = labelTextFor(rd);
      if (String(rd.value).trim().toLowerCase() === low || rTxt.includes(low)) {
        rd.click();
        ok = true;
        break;
      }
    }
  } else {
    ok = setNativeVal(el, val);
  }
  if (ok) {
    try { el.style.outline = '2px solid #10b981'; } catch {}
  }
  return JSON.stringify({
    filled: ok,
    tagName: tag,
    inputType: (el.type || '').toLowerCase(),
    triggeredWait: ok && (tag === 'SELECT' || el.type === 'radio' || el.type === 'checkbox' || hasChangeHook || (window.__pfPendingRequests || 0) > 0)
  });
})()
"@
          $oneRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsFillOne; returnByValue = $true }
          $parsedOne = if ($oneRes -and $oneRes.result -and $oneRes.result.value) { $oneRes.result.value | ConvertFrom-Json } else { $null }
          if ($parsedOne -and $parsedOne.filled) {
            $filledN++
            $needsWait = ($m.waitsForLoad -eq $true) -or ($parsedOne.triggeredWait -eq $true)
            if (-not $needsWait -and $parsedOne.tagName -ne "SELECT") {
              $appliedSimpleList += @{ selector = $selText; label = $lblText; sourceKey = $sKey; value = $val }
            }
            if ($needsWait) {
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "waiting_load"
                statusMessage = "Selected [$lblText] — waiting for website to load dependent data..."
                logMessage = "Selected [$lblText], waiting for website reload/AJAX..."
                logLevel = "info"
              }
              Start-Sleep -Milliseconds 450
              $null = Wait-BrowserPageReady ([ref]$ws) $cdpPort ([ref]$curTabId) 18
              # Restore any earlier simple inputs if an ASP.NET partial/full postback wiped them
              if ($appliedSimpleList.Count -gt 0) {
                $reapplyJson = (@($appliedSimpleList) | ConvertTo-Json -Depth 6 -Compress)
                $jsReapply = @"
(() => {
  $jsFieldHelper
  const items = $reapplyJson || [];
  let fixed = 0;
  for (const it of items) {
    const el = pick(it.selector) || heuristicPick(it.label, it.sourceKey);
    if (!el || el.tagName === 'SELECT' || el.type === 'radio' || el.type === 'checkbox') continue;
    if (!String(el.value || '').trim() && it.value) {
      if (setNativeVal(el, it.value)) fixed++;
    }
  }
  return fixed;
})()
"@
                try { $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsReapply; returnByValue = $true } } catch { }
              }
              Post-AutomationUpdate $baseServer $hdrs $runId @{
                status = "filling_fields"
                statusMessage = "Website ready — continuing remaining form fields..."
              }
            }
          }
        }

        # Stage Self-Made Swaghoshna PDF + Extra Attachments -> Try Auto-Attaching to Portal File Inputs
        $runFolder = Join-Path $AutomationTempDir ([string]$run.runCode)
        New-Item -ItemType Directory -Force -Path $runFolder | Out-Null
        $stagedMsg = "Filled $filledN/$($expectedEntries.Count) field(s)."
        $stagedFiles = @()

        if ($run.generatedDocBase64) {
          $pdfName = if ($run.generatedDocName) { [IO.Path]::GetFileName([string]$run.generatedDocName) } else { "Swaghoshna_Self_Declaration.pdf" }
          $localPdfPath = Join-Path $runFolder $pdfName
          $b64Clean = ([string]$run.generatedDocBase64) -replace '^data:[^;]+;base64,', ''
          [IO.File]::WriteAllBytes($localPdfPath, [Convert]::FromBase64String($b64Clean))
          $stagedFiles += @{ Path = $localPdfPath; Name = $pdfName; Selector = $(if ($tpl.selfDeclarationUploadSelector) { [string]$tpl.selfDeclarationUploadSelector } else { "input[type='file']" }) }
        }
        if ($run.extraAttachments) {
          foreach ($att in @($run.extraAttachments)) {
            if (-not $att -or -not $att.base64) { continue }
            $attName = [IO.Path]::GetFileName([string]$att.filename)
            if (-not $attName) { $attName = "Attachment_$(Get-Random).pdf" }
            $attPath = Join-Path $runFolder $attName
            $attB64 = ([string]$att.base64) -replace '^data:[^;]+;base64,', ''
            [IO.File]::WriteAllBytes($attPath, [Convert]::FromBase64String($attB64))
            $stagedFiles += @{ Path = $attPath; Name = $attName; Selector = $(if ($att.targetSelector) { [string]$att.targetSelector } else { "" }) }
          }
        }
        $attachedCount = 0
        if ($stagedFiles.Count -gt 0) {
          Post-AutomationUpdate $baseServer $hdrs $runId @{
            status = "staging_documents"
            statusMessage = "Staging & attaching $($stagedFiles.Count) document(s)..."
          }
          $stagedMsg += " Staged $($stagedFiles.Count) doc(s)."
          try {
            $docRoot = Invoke-CdpCommand $ws "DOM.getDocument" @{ depth = 2 }
            if ($docRoot -and $docRoot.root) {
              foreach ($sf in $stagedFiles) {
                $selToUse = if ($sf.Selector) { $sf.Selector } else { "input[type='file']" }
                $qRes = Invoke-CdpCommand $ws "DOM.querySelector" @{ nodeId = $docRoot.root.nodeId; selector = $selToUse }
                if ($qRes -and $qRes.nodeId -gt 0) {
                  $null = Invoke-CdpCommand $ws "DOM.setFileInputFiles" @{ nodeId = $qRes.nodeId; files = @($sf.Path) }
                  $attachedCount++
                }
              }
              if ($attachedCount -gt 0) { $stagedMsg += " Attached $attachedCount file(s)." }
            }
          } catch { }
        }

        # Live Verification Pass: Read back every expected value from live DOM, retry any missed fields once, build verificationReport
        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "verifying_fields"
          statusMessage = "Verifying filled values on live website before asking for Submit approval..."
          logMessage = "Running live DOM read-back verification across $($expectedEntries.Count) field(s)..."
          logLevel = "info"
        }
        Start-Sleep -Milliseconds 400
        $expectedJson = (@($expectedEntries) | ConvertTo-Json -Depth 6 -Compress)
        $jsVerifyScript = @"
(() => {
  $jsFieldHelper
  const expected = $expectedJson || [];
  const readLiveValue = (item) => {
    const el = pick(item.selector) || heuristicPick(item.label, item.sourceKey);
    if (!el) return { found: false, actual: '', matched: false };
    const tag = el.tagName.toUpperCase();
    const expStr = String(item.expected ?? '').trim();
    const expLow = expStr.toLowerCase();
    if (tag === 'SELECT') {
      const selOpt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      const optVal = String(el.value || '').trim();
      const optTxt = selOpt ? String(selOpt.text || '').trim() : '';
      const matched = Boolean(
        optVal && (
          optVal.toLowerCase() === expLow ||
          optTxt.toLowerCase() === expLow ||
          optTxt.toLowerCase().includes(expLow)
        )
      );
      return { found: true, actual: optTxt || optVal, matched, el };
    }
    if (el.type === 'checkbox') {
      const want = /^(true|1|yes|on|checked)$/i.test(expLow);
      const actual = el.checked ? 'Yes' : 'No';
      return { found: true, actual, matched: el.checked === want, el };
    }
    if (el.type === 'radio') {
      const radios = el.name ? Array.from(document.querySelectorAll('input[type="radio"][name="' + String(el.name).replace(/"/g, '\\"') + '"]')) : [el];
      const checked = radios.find(r => r.checked);
      if (!checked) return { found: true, actual: '', matched: false, el };
      const act = String(checked.value || '').trim();
      const actTxt = labelTextFor(checked);
      const matched = act.toLowerCase() === expLow || actTxt.includes(expLow);
      return { found: true, actual: act, matched, el };
    }
    const act = String(el.value || '').trim();
    const matched = act.toLowerCase() === expLow;
    return { found: true, actual: act, matched, el };
  };

  // Pass 1 check + single retry for missed/mismatched fields
  for (const item of expected) {
    const r = readLiveValue(item);
    if (!r.matched && r.el) {
      const el = r.el;
      const val = String(item.expected ?? '');
      if (el.tagName === 'SELECT') {
        const low = val.trim().toLowerCase();
        const opt = Array.from(el.options || []).find(o => String(o.value).trim().toLowerCase() === low || String(o.text || '').toLowerCase().includes(low));
        if (opt) setNativeVal(el, opt.value);
      } else if (el.type === 'checkbox') {
        const want = /^(true|1|yes|on|checked)$/i.test(val.trim());
        if (el.checked !== want) el.click();
      } else if (el.type === 'radio') {
        const low = val.trim().toLowerCase();
        const radios = el.name ? Array.from(document.querySelectorAll('input[type="radio"][name="' + String(el.name).replace(/"/g, '\\"') + '"]')) : [el];
        for (const rd of radios) {
          if (String(rd.value).trim().toLowerCase() === low || labelTextFor(rd).includes(low)) { rd.click(); break; }
        }
      } else {
        setNativeVal(el, val);
      }
    }
  }

  // Final read-back report
  const fields = [];
  let matchedCount = 0;
  let mismatchCount = 0;
  let missingCount = 0;
  for (const item of expected) {
    const r = readLiveValue(item);
    let status = 'matched';
    if (!r.found || !r.actual) {
      status = 'missing';
      missingCount++;
    } else if (!r.matched) {
      status = 'mismatch';
      mismatchCount++;
    } else {
      matchedCount++;
    }
    if (r.el) {
      try { r.el.style.outline = status === 'matched' ? '2px solid #10b981' : '2px solid #f59e0b'; } catch {}
    }
    fields.push({
      label: String(item.label || item.sourceKey || 'Field').slice(0, 100),
      sourceKey: String(item.sourceKey || '').slice(0, 60),
      expected: String(item.expected || '').slice(0, 200),
      actual: String(r.actual || '').slice(0, 200),
      matched: status === 'matched',
      status
    });
  }
  const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
  const fileCountOnDom = fileInputs.reduce((acc, f) => acc + (f.files ? f.files.length : 0), 0);
  return JSON.stringify({
    verifiedAt: new Date().toISOString(),
    totalChecked: fields.length,
    matchedCount,
    mismatchCount,
    missingCount,
    allVerified: fields.length > 0 && mismatchCount === 0 && missingCount === 0,
    fileCountOnDom,
    fields
  });
})()
"@
        $verRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsVerifyScript; returnByValue = $true }
        $vrObj = if ($verRes -and $verRes.result -and $verRes.result.value) { $verRes.result.value | ConvertFrom-Json } else { $null }
        $verSummary = if ($vrObj) { "Verified $($vrObj.matchedCount)/$($vrObj.totalChecked) field(s) matched" } else { $stagedMsg }

        $updatePayload = @{
          status = "awaiting_admin_submit_permission"
          statusMessage = "$verSummary. Ready for Admin review — grant final approval to Submit."
          stagingFolderPath = $runFolder
          logMessage = "$verSummary ($stagedMsg) — awaiting Main Admin 'Approve & Final Submit'."
          logLevel = $(if ($vrObj -and $vrObj.allVerified) { "ok" } else { "warn" })
        }
        if ($vrObj) {
          $updatePayload.verificationReport = @{
            verifiedAt = [string]$vrObj.verifiedAt
            totalChecked = [int]$vrObj.totalChecked
            matchedCount = [int]$vrObj.matchedCount
            mismatchCount = [int]$vrObj.mismatchCount
            missingCount = [int]$vrObj.missingCount
            allVerified = [bool]$vrObj.allVerified
            fields = @($vrObj.fields)
          }
        }

        $state.FilledDone = $true
        Post-AutomationUpdate $baseServer $hdrs $runId $updatePayload
        Push-Log "OK" "Automation [$($run.runCode)] $verSummary — awaiting Admin final submit approval."
        return
      }

      # Stage 5: Final Admin Permission Granted -> Click Submit!
      if ($st -eq "awaiting_admin_submit_permission" -and $run.adminSubmitApproved -eq $true) {
        $jsSubmitFinal = @"
(() => {
  $jsSafePickHelper
  const b = pick($jsSubmitBtnSel) || document.querySelector('button[type="submit"],input[type="submit"]');
  if (b) { b.click(); return true; }
  return false;
})()
"@
        $null = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsSubmitFinal; returnByValue = $true }
        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "submitted"
          statusMessage = "Final Submit triggered with explicit Main Admin permission."
          logMessage = "Final Submit triggered with explicit Main Admin permission."
          logLevel = "ok"
        }
        Push-Log "OK" "Automation [$($run.runCode)] submitted with Main Admin approval."
        $null = $activeRunStates.Remove($runId)
      }
    } catch {
      Post-AutomationUpdate $baseServer $hdrs $runId @{
        status = "error"
        statusMessage = "PC Browser Automation error: $($_.Exception.Message)"
        logMessage = "PC Browser Automation error: $($_.Exception.Message)"
        logLevel = "error"
      }
    } finally {
      if ($ws) { try { $ws.Dispose() } catch { } }
    }
  }

  $tick = 0
  $seenPayIds = New-Object 'System.Collections.Generic.HashSet[string]'
  $isFirstPayPoll = $true
  Push-Log "INFO" "Admin PC Software started on [$pcName] | Local Runtime: $($shared.LocalUrl)/admin"

  while ($shared.Running) {
    $activeServer = ([string]$shared.ServerUrl).Trim().TrimEnd('/')
    $activeShopId = [string]$shared.ShopId
    $activeKey = [string]$shared.AgentKey
    $headers = @{ "X-Agent-Key" = $activeKey; "X-PC-Name" = $pcName }

    # Update pending outbox count locally even when offline
    if (Test-Path $OutboxPath) {
      try {
        $ob = Get-Content -Path $OutboxPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $shared.OutboxCount = if ($ob) { @($ob).Count } else { 0 }
      } catch { $shared.OutboxCount = 0 }
    } else { $shared.OutboxCount = 0 }

    try {
      if ($shared.SyncNow -or ($tick % 20 -eq 0)) {
        $shared.SyncNow = $false
        try {
          $printers = Get-PrintFlowPrinterPayload
          $readyPrinters = @($printers | Where-Object { $_.isReady -eq $true })
          $browsersList = @(Get-PrintFlowInstalledBrowsers ([string]$shared.BrowserExePath))
          $shared.PrinterCount = $printers.Count
          $shared.ReadyPrinterCount = $readyPrinters.Count
          $payload = @{ pcName = $pcName; printers = $printers; browsers = $browsersList } | ConvertTo-Json -Depth 5
          $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
          $null = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/printers" -Headers $headers -Method Post -Body $payloadBytes -TimeoutSec 10
          Push-Log "OK" "Synced $($readyPrinters.Count) ready printer(s) & $($browsersList.Count) browser(s)"
        } catch {
          Push-Log "WARN" "Printer/browser sync warning (PC connection continues): $($_.Exception.Message)"
        }
      }

      # Two-Way Outbox Sync & Snapshot Cache Refresh when Connected
      if ($shared.SyncOutboxNow -or ($tick % 10 -eq 0)) {
        $shared.SyncOutboxNow = $false
        try {
          if (Test-Path $OutboxPath) {
            $rawOb = Get-Content -Path $OutboxPath -Raw -Encoding UTF8
            $obArr = if ($rawOb) { @($rawOb | ConvertFrom-Json) } else { @() }
            if ($obArr.Count -gt 0) {
              $syncBody = @{ pcName = $pcName; mutations = $obArr } | ConvertTo-Json -Depth 12 -Compress
              $syncRes = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/offline-sync" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($syncBody)) -TimeoutSec 15
              if ($syncRes -and $syncRes.ok) {
                $appliedSet = @{}
                foreach ($aid in @($syncRes.appliedIds)) { $appliedSet[[string]$aid] = $true }
                $rem = @($obArr | Where-Object { -not $appliedSet.ContainsKey([string]$_.mutationId) })
                if ($rem.Count -eq 0) { Remove-Item $OutboxPath -Force -ErrorAction SilentlyContinue } else { $rem | ConvertTo-Json -Depth 12 | Set-Content -Path $OutboxPath -Encoding UTF8 }
                $shared.OutboxCount = $rem.Count
                if ($syncRes.snapshot) {
                  $syncRes.snapshot | ConvertTo-Json -Depth 12 -Compress | Set-Content -Path $SnapshotPath -Encoding UTF8
                }
                Push-Log "OK" "Two-way Sync: pushed $($appliedSet.Count) offline change(s) to live server!"
              }
            }
          }
          if ($tick % 30 -eq 0) {
            $snapResp = Invoke-WebRequest -Uri "$activeServer/api/agent/offline-snapshot?shopId=$([uri]::EscapeDataString($activeShopId))&agentKey=$([uri]::EscapeDataString($activeKey))" -Headers $headers -TimeoutSec 15 -UseBasicParsing
            if ($snapResp.StatusCode -eq 200 -and $snapResp.Content -and -not $snapResp.Content.TrimStart().StartsWith('<')) {
              $snapResp.Content | Set-Content -Path $SnapshotPath -Encoding UTF8
            }
          }
        } catch { }
      }

      if ($shared.AutoPrint) {
        $pendingPath = "/api/agent/pending?shopId=$([uri]::EscapeDataString($activeShopId))&pcName=$([uri]::EscapeDataString($pcName))"
        $resp = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath $pendingPath -Headers $headers -Method Get -TimeoutSec 12
        $shared.Connected = $true
        $shared.LastSync = (Get-Date -Format "HH:mm:ss")
        $shared.LastError = ""
        if ($resp -and $resp.webBundleVersion) {
          Sync-LocalWebDistBundleIfNeeded ([string]$resp.webBundleVersion) $activeServer $headers
        }

        if ($resp.recentPaidJobs) {
          $paidList = @($resp.recentPaidJobs)
          for ($pi = $paidList.Count - 1; $pi -ge 0; $pi--) {
            $pj = $paidList[$pi]
            $pidStr = [string]$pj.id
            if (-not $pidStr -or $seenPayIds.Contains($pidStr)) { continue }
            $null = $seenPayIds.Add($pidStr)
            if ($isFirstPayPoll -and $pj.paidAt) {
              $parsedPaidAt = [DateTimeOffset]::MinValue
              if (-not [DateTimeOffset]::TryParse([string]$pj.paidAt, [ref]$parsedPaidAt) -or (([DateTimeOffset]::UtcNow - $parsedPaidAt.ToUniversalTime()).TotalSeconds -gt 90)) {
                continue
              }
            }
            $amtStr = "{0:0.00}" -f ([double]$pj.totalAmount)
            $custName = if ($pj.customerName) { [string]$pj.customerName } else { "Customer" }
            $methodRaw = if ($pj.paymentMethod) { [string]$pj.paymentMethod } else { "upi" }
            $shared.PayEvents.Enqueue([PSCustomObject]@{
              Time = (Get-Date -Format "HH:mm:ss"); Code = [string]$pj.code; Customer = $custName; Amount = $amtStr; Method = $methodRaw.ToUpper(); File = [string]$pj.originalFilename
            })
            Push-Log "PAY" "Payment Received: Rs.$amtStr ($($pj.code)) - $custName [$methodRaw]"
          }
          $isFirstPayPoll = $false
        }

        foreach ($job in $resp.jobs) {
          if (-not $shared.Running -or -not $shared.AutoPrint) { break }
          $targetPrinter = if ($job.assignedPrinter) { [string]$job.assignedPrinter } elseif ($job.options.colorMode -eq "color") { [string]$cfg.colorPrinter } else { [string]$cfg.bwPrinter }
          $jobProfile = Resolve-JobPrinterProfile $job
          Push-JobEvent $job.code $job.originalFilename $targetPrinter "Printing" "Profile: $jobProfile - downloading..."
          Push-Log "INFO" "Dispatching $($job.code) ($($job.originalFilename)) -> $targetPrinter [$jobProfile]"
          try {
            $pBody = @{ status = "printing"; pcName = $pcName; printerName = $targetPrinter; message = "Sent to PC ($pcName) - printing on $targetPrinter ($jobProfile)..." } | ConvertTo-Json
            $null = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($pBody)) -TimeoutSec 10

            $safeExt = if ($job.fileExtension) { $job.fileExtension } else { ".pdf" }
            $localFile = Join-Path $TempDir "$($job.id)$safeExt"
            if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
            $dlResp = Invoke-WebRequest -Uri "$activeServer/api/agent/jobs/$($job.id)/file?agentKey=$([uri]::EscapeDataString($activeKey))" -Headers $headers -OutFile $localFile -PassThru -TimeoutSec 60 -UseBasicParsing
            $isSliced = $false
            try { if ($dlResp.Headers["X-PrintFlow-Sliced"] -eq "1") { $isSliced = $true } } catch { }

            $outcome = Print-JobFileLocal $job $localFile $targetPrinter $isSliced $pcName
            $doneBody = @{ status = "completed"; pcName = $pcName; printerName = $targetPrinter; message = "$outcome ($pcName)" } | ConvertTo-Json
            $null = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($doneBody)) -TimeoutSec 10

            $shared.JobsPrinted = [int]$shared.JobsPrinted + 1
            Push-JobEvent $job.code $job.originalFilename $targetPrinter "Completed" $outcome
            Push-Log "OK" "Printed $($job.code): $outcome"
            if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
          } catch {
            $errMsg = [string]$_.Exception.Message
            Push-JobEvent $job.code $job.originalFilename $targetPrinter "Error" $errMsg
            Push-Log "ERR" "Failed $($job.code): $errMsg"
            try {
              $eBody = @{ status = "error"; pcName = $pcName; printerName = $targetPrinter; message = $errMsg } | ConvertTo-Json
              $null = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($eBody)) -TimeoutSec 10
            } catch { }
          }
        }
      } else {
        $hbBody = @{ pcName = $pcName } | ConvertTo-Json
        $hbResp = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/heartbeat" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($hbBody)) -TimeoutSec 10
        $shared.Connected = $true
        $shared.LastError = ""
        $shared.LastSync = "$(Get-Date -Format 'HH:mm:ss') (Paused)"
        if ($hbResp -and $hbResp.webBundleVersion) {
          Sync-LocalWebDistBundleIfNeeded ([string]$hbResp.webBundleVersion) $activeServer $headers
        }
      }

      # Poll Main-Admin Guided Form Automation Queue + Live DOM Inspect + Teach/Learn Mode Recorder + Browser Sync
      if ($tick % 2 -eq 0) {
        try {
          $autoResp = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/automation/pending" -Headers $headers -Method Get -TimeoutSec 10
          if ($autoResp -and $autoResp.preferredBrowser) {
            $pb = $autoResp.preferredBrowser
            if ($pb.mode -eq "auto") {
              $shared.BrowserId = "auto"
              $shared.BrowserExePath = ""
            } elseif ($pb.executablePath) {
              $shared.BrowserId = if ($pb.browserId) { [string]$pb.browserId } else { "custom" }
              $shared.BrowserExePath = [string]$pb.executablePath
            } elseif ($pb.browserId) {
              $shared.BrowserId = [string]$pb.browserId
              $shared.BrowserExePath = ""
            }
          }
          if ($autoResp -and $autoResp.scanBrowsersNow) {
            $bListNow = @(Get-PrintFlowInstalledBrowsers ([string]$shared.BrowserExePath))
            $bBody = @{ pcName = $pcName; browsers = $bListNow } | ConvertTo-Json -Depth 5 -Compress
            $null = Invoke-PrintFlowApi -BaseServer $activeServer -ApiPath "/api/agent/automation/browsers" -Headers $headers -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($bBody)) -TimeoutSec 10
            Push-Log "INFO" "Uploaded $($bListNow.Count) installed browser(s) to Admin Dashboard."
          }
          if ($autoResp -and $autoResp.inspectRequest) {
            Inspect-AutomationBrowserPage $autoResp.inspectRequest $activeServer $headers
          }
          Sync-AutomationLearnSession $(if ($autoResp) { $autoResp.learnSession } else { $null }) $activeServer $headers
          if ($autoResp -and $autoResp.runs) {
            foreach ($arun in @($autoResp.runs)) {
              Process-AutomationRun $arun $activeServer $headers
            }
          }
        } catch { }
      }
    } catch {
      $shared.Connected = $false
      $shared.LastError = [string]$_.Exception.Message
      if ($tick % 5 -eq 0) { Push-Log "WARN" "Offline mode ($($shared.LocalUrl) active): $($shared.LastError)" }
    }
    $tick++
    Start-Sleep -Seconds ([Math]::Max(2, [int]$cfg.pollSeconds))
  }
}

# Start Local HTTP Runspace + Background Worker Runspace
$rsHttp = [runspacefactory]::CreateRunspace()
$rsHttp.ApartmentState = "MTA"
$rsHttp.Open()
$psHttp = [powershell]::Create()
$psHttp.Runspace = $rsHttp
$null = $psHttp.AddScript($httpServerCode).AddArgument($cfg).AddArgument($pcName).AddArgument($TempDir).AddArgument($WebDistDir).AddArgument($SnapshotPath).AddArgument($OutboxPath).AddArgument($localPort).AddArgument($shared).AddArgument($HelperScriptPath)
$null = $psHttp.BeginInvoke()

$rs = [runspacefactory]::CreateRunspace()
$rs.ApartmentState = "STA"
$rs.ThreadOptions = "ReuseThread"
$rs.Open()
$psWorker = [powershell]::Create()
$psWorker.Runspace = $rs
$null = $psWorker.AddScript($workerCode).AddArgument($cfg).AddArgument($pcName).AddArgument($TempDir).AddArgument($InstallDir).AddArgument($WebDistDir).AddArgument($SnapshotPath).AddArgument($OutboxPath).AddArgument($AutomationTempDir).AddArgument($cdpPort).AddArgument($shared).AddArgument($HelperScriptPath)
$null = $psWorker.BeginInvoke()

# ==============================================================================
# Build Windows Forms GUI Window
# ==============================================================================
$form = New-Object System.Windows.Forms.Form
$form.Text = "PrintFlow Admin PC Software (Online+Offline) - $($cfg.shopName) [$pcName]"
$form.Size = New-Object System.Drawing.Size(960, 640)
$form.MinimumSize = New-Object System.Drawing.Size(800, 520)
$form.StartPosition = "CenterScreen"
$form.BackColor = [System.Drawing.Color]::FromArgb(248, 250, 252)
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)

$headerPanel = New-Object System.Windows.Forms.Panel
$headerPanel.Dock = "Top"
$headerPanel.Height = 78
$headerPanel.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$headerPanel.Padding = New-Object System.Windows.Forms.Padding(16, 12, 16, 12)
$form.Controls.Add($headerPanel)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = "PrintFlow Admin PC Software - $($cfg.shopName) (Online + Offline)"
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 13)
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(16, 12)
$headerPanel.Controls.Add($lblTitle)

$lblSub = New-Object System.Windows.Forms.Label
$lblSub.Text = "PC: $pcName  |  Portal: $localBaseUrl/admin  |  Ready Printers: 0  |  Printed: 0"
$lblSub.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
$lblSub.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$lblSub.AutoSize = $true
$lblSub.Location = New-Object System.Drawing.Point(16, 44)
$headerPanel.Controls.Add($lblSub)

$lblStatusBadge = New-Object System.Windows.Forms.Label
$lblStatusBadge.Text = "  CONNECTING...  "
$lblStatusBadge.BackColor = [System.Drawing.Color]::FromArgb(217, 119, 6)
$lblStatusBadge.ForeColor = [System.Drawing.Color]::White
$lblStatusBadge.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
$lblStatusBadge.AutoSize = $true
$lblStatusBadge.Padding = New-Object System.Windows.Forms.Padding(8, 5, 8, 5)
$lblStatusBadge.Anchor = "Top,Right"
$lblStatusBadge.Location = New-Object System.Drawing.Point(685, 22)
$headerPanel.Controls.Add($lblStatusBadge)

$toolPanel = New-Object System.Windows.Forms.FlowLayoutPanel
$toolPanel.Dock = "Top"
$toolPanel.AutoSize = $true
$toolPanel.AutoSizeMode = "GrowAndShrink"
$toolPanel.WrapContents = $true
$toolPanel.BackColor = [System.Drawing.Color]::White
$toolPanel.Padding = New-Object System.Windows.Forms.Padding(12, 8, 12, 8)
$form.Controls.Add($toolPanel)

$btnOpenLocalAdmin = New-Object System.Windows.Forms.Button
$btnOpenLocalAdmin.Text = "Open Full Admin (Online+Offline)"
$btnOpenLocalAdmin.Size = New-Object System.Drawing.Size(215, 34)
$btnOpenLocalAdmin.FlatStyle = "Flat"
$btnOpenLocalAdmin.BackColor = [System.Drawing.Color]::FromArgb(37, 99, 235)
$btnOpenLocalAdmin.ForeColor = [System.Drawing.Color]::White
$btnOpenLocalAdmin.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9)
$btnOpenLocalAdmin.Add_Click({
  $adminUrl = "$($shared.LocalUrl)/admin?windows_app=1&shop=$([uri]::EscapeDataString([string]$shared.ShopId))"
  $browser = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if ($browser) { Start-Process -FilePath $browser -ArgumentList "--app=`"$adminUrl`"" } else { Start-Process $adminUrl }
})
$toolPanel.Controls.Add($btnOpenLocalAdmin)

$btnToggleAuto = New-Object System.Windows.Forms.Button
$btnToggleAuto.Text = if ($shared.AutoPrint) { "Auto-Print: ON" } else { "Auto-Print: PAUSED" }
$btnToggleAuto.Size = New-Object System.Drawing.Size(130, 34)
$btnToggleAuto.FlatStyle = "Flat"
$btnToggleAuto.BackColor = if ($shared.AutoPrint) { [System.Drawing.Color]::FromArgb(220, 252, 231) } else { [System.Drawing.Color]::FromArgb(254, 243, 199) }
$btnToggleAuto.ForeColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$btnToggleAuto.Add_Click({
  $shared.AutoPrint = -not $shared.AutoPrint
  $btnToggleAuto.Text = if ($shared.AutoPrint) { "Auto-Print: ON" } else { "Auto-Print: PAUSED" }
  $btnToggleAuto.BackColor = if ($shared.AutoPrint) { [System.Drawing.Color]::FromArgb(220, 252, 231) } else { [System.Drawing.Color]::FromArgb(254, 243, 199) }
  Enqueue-Log "INFO" ("Auto-Print " + $(if ($shared.AutoPrint) { "RESUMED" } else { "PAUSED" }))
})
$toolPanel.Controls.Add($btnToggleAuto)

$btnSyncAll = New-Object System.Windows.Forms.Button
$btnSyncAll.Text = "Sync Printers & Changes"
$btnSyncAll.Size = New-Object System.Drawing.Size(160, 34)
$btnSyncAll.FlatStyle = "Flat"
$btnSyncAll.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$btnSyncAll.Add_Click({
  $shared.SyncNow = $true
  $shared.SyncOutboxNow = $true
  Enqueue-Log "INFO" "Triggered manual printer & two-way cloud sync..."
})
$toolPanel.Controls.Add($btnSyncAll)

$btnPaySound = New-Object System.Windows.Forms.Button
$btnPaySound.Text = if ($shared.SoundAlerts) { "Pay Sound: ON" } else { "Pay Sound: MUTED" }
$btnPaySound.Size = New-Object System.Drawing.Size(122, 34)
$btnPaySound.FlatStyle = "Flat"
$btnPaySound.BackColor = if ($shared.SoundAlerts) { [System.Drawing.Color]::FromArgb(209, 250, 229) } else { [System.Drawing.Color]::FromArgb(241, 245, 249) }
$btnPaySound.Add_Click({
  $shared.SoundAlerts = -not $shared.SoundAlerts
  $btnPaySound.Text = if ($shared.SoundAlerts) { "Pay Sound: ON" } else { "Pay Sound: MUTED" }
  $btnPaySound.BackColor = if ($shared.SoundAlerts) { [System.Drawing.Color]::FromArgb(209, 250, 229) } else { [System.Drawing.Color]::FromArgb(241, 245, 249) }
  $cfg.soundAlerts = $shared.SoundAlerts
  try { $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8 } catch { }
})
$toolPanel.Controls.Add($btnPaySound)

$btnServerCfg = New-Object System.Windows.Forms.Button
$btnServerCfg.Text = "Website URL"
$btnServerCfg.Size = New-Object System.Drawing.Size(100, 34)
$btnServerCfg.FlatStyle = "Flat"
$btnServerCfg.BackColor = [System.Drawing.Color]::FromArgb(254, 249, 195)
$btnServerCfg.ForeColor = [System.Drawing.Color]::FromArgb(133, 77, 14)
$btnServerCfg.Add_Click({
  $dlg = New-Object System.Windows.Forms.Form
  $dlg.Text = "PrintFlow Website / Server Settings"
  $dlg.Size = New-Object System.Drawing.Size(480, 265)
  $dlg.StartPosition = "CenterParent"
  $dlg.FormBorderStyle = "FixedDialog"
  $dlg.MaximizeBox = $false; $dlg.MinimizeBox = $false
  $l1 = New-Object System.Windows.Forms.Label; $l1.Text = "Website URL (e.g. https://autoprint.upgradenetwork.in):"; $l1.Location = New-Object System.Drawing.Point(16, 14); $l1.AutoSize = $true; $dlg.Controls.Add($l1)
  $tUrl = New-Object System.Windows.Forms.TextBox; $tUrl.Text = [string]$shared.ServerUrl; $tUrl.Location = New-Object System.Drawing.Point(16, 36); $tUrl.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tUrl)
  $l2 = New-Object System.Windows.Forms.Label; $l2.Text = "Shop ID:"; $l2.Location = New-Object System.Drawing.Point(16, 70); $l2.AutoSize = $true; $dlg.Controls.Add($l2)
  $tShop = New-Object System.Windows.Forms.TextBox; $tShop.Text = [string]$shared.ShopId; $tShop.Location = New-Object System.Drawing.Point(16, 92); $tShop.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tShop)
  $l3 = New-Object System.Windows.Forms.Label; $l3.Text = "Agent Key:"; $l3.Location = New-Object System.Drawing.Point(16, 126); $l3.AutoSize = $true; $dlg.Controls.Add($l3)
  $tKey = New-Object System.Windows.Forms.TextBox; $tKey.Text = [string]$shared.AgentKey; $tKey.Location = New-Object System.Drawing.Point(16, 148); $tKey.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tKey)
  $btnSave = New-Object System.Windows.Forms.Button; $btnSave.Text = "Save & Reconnect"; $btnSave.Location = New-Object System.Drawing.Point(296, 186); $btnSave.Size = New-Object System.Drawing.Size(150, 30)
  $btnSave.DialogResult = [System.Windows.Forms.DialogResult]::OK; $dlg.Controls.Add($btnSave); $dlg.AcceptButton = $btnSave
  if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) {
    $newUrl = ($tUrl.Text).Trim()
    if ($newUrl -and $newUrl -notmatch '^https?://') { $newUrl = "https://$newUrl" }
    $newUrl = ($newUrl.TrimEnd('/')) -replace '/admin/?$', ''
    $newShop = ($tShop.Text).Trim(); $newKey = ($tKey.Text).Trim()
    if ($newUrl) {
      $shared.ServerUrl = $newUrl
      if ($newShop) { $shared.ShopId = $newShop }
      if ($newKey) { $shared.AgentKey = $newKey }
      $cfg.serverUrl = $shared.ServerUrl; $cfg.shopId = $shared.ShopId; $cfg.agentKey = $shared.AgentKey
      $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8
      $shared.SyncNow = $true; $shared.SyncOutboxNow = $true
      Enqueue-Log "INFO" "Updated Server URL -> $($shared.ServerUrl)"
    }
  }
})
$toolPanel.Controls.Add($btnServerCfg)

$btnAutoBrowser = New-Object System.Windows.Forms.Button
$btnAutoBrowser.Text = "Browser"
$btnAutoBrowser.Size = New-Object System.Drawing.Size(88, 34)
$btnAutoBrowser.FlatStyle = "Flat"
$btnAutoBrowser.BackColor = [System.Drawing.Color]::FromArgb(224, 231, 255)
$btnAutoBrowser.ForeColor = [System.Drawing.Color]::FromArgb(49, 46, 129)
$btnAutoBrowser.Add_Click({
  $installed = @(Get-PrintFlowInstalledBrowsers ([string]$shared.BrowserExePath))
  $dlg = New-Object System.Windows.Forms.Form
  $dlg.Text = "Choose Automation Browser"
  $dlg.Size = New-Object System.Drawing.Size(500, 250)
  $dlg.StartPosition = "CenterParent"
  $dlg.FormBorderStyle = "FixedDialog"
  $dlg.MaximizeBox = $false; $dlg.MinimizeBox = $false

  $l1 = New-Object System.Windows.Forms.Label
  $l1.Text = "Select Installed Browser for Form Automation:"
  $l1.Location = New-Object System.Drawing.Point(16, 14); $l1.AutoSize = $true
  $dlg.Controls.Add($l1)

  $cmb = New-Object System.Windows.Forms.ComboBox
  $cmb.DropDownStyle = "DropDownList"
  $cmb.Location = New-Object System.Drawing.Point(16, 38)
  $cmb.Size = New-Object System.Drawing.Size(450, 26)
  $choices = @(@{ id = "auto"; label = "Auto-Detect Best Chromium Browser (Recommended)"; exe = ""; cdp = $true })
  foreach ($b in $installed) {
    $tag = if ($b.cdpSupported) { "CDP Auto-Fill Ready" } else { "No CDP Auto-Fill" }
    $verTxt = if ($b.version) { " v$($b.version)" } else { "" }
    $choices += @{ id = [string]$b.id; label = "$($b.name)$verTxt [$tag]"; exe = [string]$b.executablePath; cdp = [bool]$b.cdpSupported }
  }
  foreach ($ch in $choices) { [void]$cmb.Items.Add($ch.label) }
  $selIdx = 0
  for ($i = 0; $i -lt $choices.Count; $i++) {
    if ($shared.BrowserExePath -and $choices[$i].exe -ieq [string]$shared.BrowserExePath) { $selIdx = $i; break }
    if ($choices[$i].id -eq [string]$shared.BrowserId) { $selIdx = $i }
  }
  if ($cmb.Items.Count -gt 0) { $cmb.SelectedIndex = $selIdx }
  $dlg.Controls.Add($cmb)

  $l2 = New-Object System.Windows.Forms.Label
  $l2.Text = "Or Custom Browser .exe Path (Optional):"
  $l2.Location = New-Object System.Drawing.Point(16, 78); $l2.AutoSize = $true
  $dlg.Controls.Add($l2)

  $tCustom = New-Object System.Windows.Forms.TextBox
  $tCustom.Text = [string]$shared.BrowserExePath
  $tCustom.Location = New-Object System.Drawing.Point(16, 100)
  $tCustom.Size = New-Object System.Drawing.Size(356, 24)
  $dlg.Controls.Add($tCustom)

  $btnBrowse = New-Object System.Windows.Forms.Button
  $btnBrowse.Text = "Browse..."
  $btnBrowse.Location = New-Object System.Drawing.Point(380, 98)
  $btnBrowse.Size = New-Object System.Drawing.Size(86, 26)
  $btnBrowse.Add_Click({
    $ofd = New-Object System.Windows.Forms.OpenFileDialog
    $ofd.Filter = "Browser Executable (*.exe)|*.exe"
    if ($ofd.ShowDialog($dlg) -eq [System.Windows.Forms.DialogResult]::OK) { $tCustom.Text = $ofd.FileName }
  })
  $dlg.Controls.Add($btnBrowse)

  $btnSaveB = New-Object System.Windows.Forms.Button
  $btnSaveB.Text = "Save & Sync to Dashboard"
  $btnSaveB.Location = New-Object System.Drawing.Point(286, 154)
  $btnSaveB.Size = New-Object System.Drawing.Size(180, 32)
  $btnSaveB.DialogResult = [System.Windows.Forms.DialogResult]::OK
  $dlg.Controls.Add($btnSaveB); $dlg.AcceptButton = $btnSaveB

  if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) {
    $picked = $choices[[Math]::Max(0, $cmb.SelectedIndex)]
    $customVal = ($tCustom.Text).Trim()
    if ($customVal -and (Test-Path -LiteralPath $customVal -PathType Leaf) -and ($customVal -ne $picked.exe)) {
      $shared.BrowserId = "custom"
      $shared.BrowserExePath = $customVal
      $prefObj = @{ mode = "custom_path"; browserId = "custom"; browserName = [IO.Path]::GetFileNameWithoutExtension($customVal); executablePath = $customVal }
    } elseif ($picked.id -eq "auto") {
      $shared.BrowserId = "auto"
      $shared.BrowserExePath = ""
      $prefObj = @{ mode = "auto" }
    } else {
      $shared.BrowserId = [string]$picked.id
      $shared.BrowserExePath = [string]$picked.exe
      $prefObj = @{ mode = "browser_id"; browserId = [string]$picked.id; browserName = [string]$picked.label; executablePath = [string]$picked.exe }
    }
    $cfg | Add-Member -NotePropertyName "automationBrowserId" -NotePropertyValue ([string]$shared.BrowserId) -Force
    $cfg | Add-Member -NotePropertyName "automationBrowserPath" -NotePropertyValue ([string]$shared.BrowserExePath) -Force
    try { $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8 } catch { }
    try {
      $bLatest = @(Get-PrintFlowInstalledBrowsers ([string]$shared.BrowserExePath))
      $syncPayload = @{ browsers = $bLatest; preferredBrowser = $prefObj } | ConvertTo-Json -Depth 5 -Compress
      $hdrNow = @{ "X-Agent-Key" = [string]$shared.AgentKey; "X-PC-Name" = $pcName }
      Invoke-RestMethod -Uri "$(([string]$shared.ServerUrl).Trim().TrimEnd('/'))/api/agent/automation/browsers" -Headers $hdrNow -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($syncPayload)) -TimeoutSec 8 | Out-Null
    } catch { }
    Enqueue-Log "OK" ("Automation Browser updated -> " + $(if ($shared.BrowserExePath) { $shared.BrowserExePath } else { $shared.BrowserId }))
  }
})
$toolPanel.Controls.Add($btnAutoBrowser)

$btnHideTray = New-Object System.Windows.Forms.Button
$btnHideTray.Text = "Tray"
$btnHideTray.Size = New-Object System.Drawing.Size(70, 34)
$btnHideTray.FlatStyle = "Flat"
$btnHideTray.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$btnHideTray.Add_Click({ $form.Hide() })
$toolPanel.Controls.Add($btnHideTray)

$payBannerPanel = New-Object System.Windows.Forms.Panel
$payBannerPanel.Dock = "Top"
$payBannerPanel.Height = 36
$payBannerPanel.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$payBannerPanel.Padding = New-Object System.Windows.Forms.Padding(16, 8, 16, 6)
$form.Controls.Add($payBannerPanel)

$lblLastPay = New-Object System.Windows.Forms.Label
$lblLastPay.Text = "Full Offline+Online Admin Runtime Ready ($localBaseUrl/admin) - Waiting for jobs or offline prints"
$lblLastPay.ForeColor = [System.Drawing.Color]::FromArgb(51, 65, 85)
$lblLastPay.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
$lblLastPay.Dock = "Fill"
$lblLastPay.TextAlign = "MiddleLeft"
$payBannerPanel.Controls.Add($lblLastPay)

$split = New-Object System.Windows.Forms.SplitContainer
$split.Orientation = "Horizontal"
$split.Size = New-Object System.Drawing.Size(920, 440)
$split.Panel1MinSize = 110
$split.Panel2MinSize = 110
$split.SplitterDistance = 210
$split.Dock = "Fill"
$split.Padding = New-Object System.Windows.Forms.Padding(12)
$form.Controls.Add($split)
$split.BringToFront()
$payBannerPanel.SendToBack()
$toolPanel.SendToBack()
$headerPanel.SendToBack()

$lvJobs = New-Object System.Windows.Forms.ListView
$lvJobs.Dock = "Fill"
$lvJobs.View = "Details"
$lvJobs.FullRowSelect = $true
$lvJobs.GridLines = $true
$lvJobs.BackColor = [System.Drawing.Color]::White
$null = $lvJobs.Columns.Add("Time", 80)
$null = $lvJobs.Columns.Add("Job Code", 90)
$null = $lvJobs.Columns.Add("Document", 200)
$null = $lvJobs.Columns.Add("Target Printer", 170)
$null = $lvJobs.Columns.Add("Status", 95)
$null = $lvJobs.Columns.Add("Details", 230)
$split.Panel1.Controls.Add($lvJobs)

$txtLog = New-Object System.Windows.Forms.TextBox
$txtLog.Dock = "Fill"
$txtLog.Multiline = $true
$txtLog.ReadOnly = $true
$txtLog.ScrollBars = "Vertical"
$txtLog.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$txtLog.ForeColor = [System.Drawing.Color]::FromArgb(226, 232, 240)
$txtLog.Font = New-Object System.Drawing.Font("Consolas", 9)
$split.Panel2.Controls.Add($txtLog)

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Application
$rawTrayText = "PrintFlow PC ($($cfg.shopName))"
if ($rawTrayText.Length -gt 60) { $rawTrayText = $rawTrayText.Substring(0, 60) }
$tray.Text = $rawTrayText
$tray.Visible = $true

$trayMenu = New-Object System.Windows.Forms.ContextMenuStrip
$miPortal = $trayMenu.Items.Add("Open Full Admin Portal (Online+Offline)")
$miPortal.Add_Click({
  $u = "$($shared.LocalUrl)/admin?windows_app=1&shop=$([uri]::EscapeDataString([string]$shared.ShopId))"
  Start-Process $u
})
$miOpen = $trayMenu.Items.Add("Show PC Software Window")
$miOpen.Add_Click({ $form.Show(); $form.WindowState = "Normal"; $form.Activate() })
$miExit = $trayMenu.Items.Add("Stop Agent & Exit")
$miExit.Add_Click({ $shared.Running = $false; $tray.Visible = $false; $form.Tag = "ForceClose"; $form.Close() })
$tray.ContextMenuStrip = $trayMenu
$tray.Add_DoubleClick({ $form.Show(); $form.WindowState = "Normal"; $form.Activate() })

$form.Add_Shown({
  try {
    $h = $split.ClientSize.Height
    if ($h -ge 240) { $split.SplitterDistance = [Math]::Min(230, [Math]::Max(120, [int]($h * 0.48))) }
  } catch { }
  $form.WindowState = "Normal"
  $form.Activate()
})

$form.Add_FormClosing({
  param($s, $e)
  if ($form.Tag -ne "ForceClose" -and $e.CloseReason -eq [System.Windows.Forms.CloseReason]::UserClosing) {
    $e.Cancel = $true
    $form.Hide()
    $tray.ShowBalloonTip(2000, "PrintFlow Admin PC Software", "Running silently in system tray ($localBaseUrl).", [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    $shared.Running = $false
    $tray.Visible = $false
  }
})

$script:ReportedHttpFail = $false
$script:ReportedWorkerFail = $false
$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 400
$uiTimer.Add_Tick({
  try {
    if (-not $shared.Running) {
      $form.Tag = "ForceClose"
      $form.Close()
      return
    }
    if ($shared.ShowUiRequested) {
      $shared.ShowUiRequested = $false
      $form.Show()
      $form.WindowState = "Normal"
      $form.Activate()
    }
    if (-not $script:ReportedHttpFail -and $psHttp -and $psHttp.InvocationStateInfo.State -eq "Failed") {
      $script:ReportedHttpFail = $true
      $rMsg = if ($psHttp.InvocationStateInfo.Reason) { $psHttp.InvocationStateInfo.Reason.Message } else { "Unknown error" }
      Enqueue-Log "ERR" "Local Web Server stopped: $rMsg"
      Write-BootTrace "Runspace HTTP failed: $rMsg"
    }
    if (-not $script:ReportedWorkerFail -and $psWorker -and $psWorker.InvocationStateInfo.State -eq "Failed") {
      $script:ReportedWorkerFail = $true
      $rMsg = if ($psWorker.InvocationStateInfo.Reason) { $psWorker.InvocationStateInfo.Reason.Message } else { "Unknown error" }
      Enqueue-Log "ERR" "Background Sync stopped: $rMsg"
      Write-BootTrace "Runspace Worker failed: $rMsg"
    }
    if ($shared.Connected) {
      $lblStatusBadge.Text = if ($shared.AutoPrint) { "  ONLINE | LIVE SYNC  " } else { "  ONLINE | PAUSED  " }
      $lblStatusBadge.BackColor = if ($shared.AutoPrint) { [System.Drawing.Color]::FromArgb(22, 163, 74) } else { [System.Drawing.Color]::FromArgb(217, 119, 6) }
    } else {
      $lblStatusBadge.Text = "  OFFLINE | LOCAL MODE  "
      $lblStatusBadge.BackColor = [System.Drawing.Color]::FromArgb(217, 119, 6)
    }
    $outboxStr = if ([int]$shared.OutboxCount -gt 0) { " | Queued Sync: $($shared.OutboxCount)" } else { "" }
    $errPreview = if (-not $shared.Connected -and $shared.LastError) { "  |  Reason: $([string]$shared.LastError)" } else { "" }
    $lblSub.Text = "PC: $pcName  |  Portal: $($shared.LocalUrl)/admin  |  Ready Printers: $($shared.ReadyPrinterCount)/$($shared.PrinterCount)  |  Printed: $($shared.JobsPrinted)$outboxStr$errPreview"

    $logEntry = $null
    while ($shared.Logs.TryDequeue([ref]$logEntry)) {
      $txtLog.AppendText("[$($logEntry.Time)] [$($logEntry.Level)] $($logEntry.Message)`r`n")
    }
    $jobEv = $null
    while ($shared.JobEvents.TryDequeue([ref]$jobEv)) {
      $item = New-Object System.Windows.Forms.ListViewItem($jobEv.Time)
      $null = $item.SubItems.Add([string]$jobEv.Code)
      $null = $item.SubItems.Add([string]$jobEv.File)
      $null = $item.SubItems.Add([string]$jobEv.Printer)
      $null = $item.SubItems.Add([string]$jobEv.Status)
      $null = $item.SubItems.Add([string]$jobEv.Detail)
      $lvJobs.Items.Insert(0, $item)
      if ($lvJobs.Items.Count -gt 100) { $lvJobs.Items.RemoveAt($lvJobs.Items.Count - 1) }
    }
    $payEv = $null
    while ($shared.PayEvents.TryDequeue([ref]$payEv)) {
      $payBannerPanel.BackColor = [System.Drawing.Color]::FromArgb(209, 250, 229)
      $lblLastPay.ForeColor = [System.Drawing.Color]::FromArgb(6, 95, 70)
      $lblLastPay.Text = "Latest Payment Received: Rs.$($payEv.Amount)  |  $($payEv.Code)  |  $($payEv.Customer) ($($payEv.Method)) at $($payEv.Time)"
      $tray.ShowBalloonTip(7000, "Payment Received: Rs.$($payEv.Amount)", "Job $($payEv.Code) - $($payEv.Customer)`n$($payEv.File)", [System.Windows.Forms.ToolTipIcon]::Info)
      if ($shared.SoundAlerts) { try { [System.Media.SystemSounds]::Asterisk.Play() } catch { } }
    }
  } catch { }
})
$uiTimer.Start()

Write-BootTrace "GUI built cleanly - opening window"
[void]$form.ShowDialog()
} catch {
  $errDetails = "PrintFlow Admin PC Software failed to start:`r`n$($_.Exception.Message)`r`n`r`n$($_.ScriptStackTrace)"
  Write-BootTrace "FATAL: $($_.Exception.Message)"
  try { [System.IO.File]::WriteAllText($StartupErrPath, $errDetails, (New-Object System.Text.UTF8Encoding($false))) } catch { }
  try {
    [System.Windows.Forms.MessageBox]::Show("PrintFlow Admin PC Software failed to start:`n`n$($_.Exception.Message)`n`nDetails saved to: $StartupErrPath", "PrintFlow Admin PC Error", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null
  } catch { }
} finally {
  if ($shared) { $shared.Running = $false }
  try { if ($uiTimer) { $uiTimer.Stop(); $uiTimer.Dispose() } } catch { }
  try { if ($tray) { $tray.Visible = $false; $tray.Dispose() } } catch { }
  try { if ($psWorker) { $psWorker.Stop(); $psWorker.Dispose() } } catch { }
  try { if ($rs) { $rs.Close(); $rs.Dispose() } } catch { }
  try { if ($psHttp) { $psHttp.Stop(); $psHttp.Dispose() } } catch { }
  try { if ($rsHttp) { $rsHttp.Close(); $rsHttp.Dispose() } } catch { }
}
'@

$AppScriptPath = Join-Path $InstallDir "PrintFlow-Admin-PC-App.ps1"
[System.IO.File]::WriteAllText($AppScriptPath, $AppScript, (New-Object System.Text.UTF8Encoding($true)))

# Validate generated PowerShell scripts using .NET Language Parser before launching
foreach ($psCheckPath in @($HelperScriptPath, $AppScriptPath)) {
  try {
    $parseErrs = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($psCheckPath, [ref]$null, [ref]$parseErrs)
    if ($parseErrs -and $parseErrs.Count -gt 0) {
      Write-Host "[ERROR] PowerShell syntax error in ${psCheckPath}:" -ForegroundColor Red
      foreach ($pe in $parseErrs) {
        Write-Host "  Line $($pe.Extent.StartLineNumber): $($pe.Message)" -ForegroundColor Yellow
      }
      Read-Host "Press Enter to exit"
      exit 1
    }
  } catch { }
}

# Create Windows Script Host silent launcher (.vbs - built-in signed Microsoft binary, never blocked by AV/SmartScreen)
$VbsLauncherPath = Join-Path $InstallDir "Launch-PrintFlow-Admin-PC.vbs"
$PsExeSystem = Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe"
if (-not (Test-Path $PsExeSystem)) { $PsExeSystem = "powershell.exe" }
$VbsSafeDir = $InstallDir.Replace('"', '""')
$VbsSafeApp = $AppScriptPath.Replace('"', '""')
$VbsSafePs = $PsExeSystem.Replace('"', '""')
$VbsContent = @'
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "__DIR__"
sh.Run """__PS__"" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""__APP__""", 0, False
'@.Replace("__DIR__", $VbsSafeDir).Replace("__PS__", $VbsSafePs).Replace("__APP__", $VbsSafeApp)
[System.IO.File]::WriteAllText($VbsLauncherPath, $VbsContent, [System.Text.Encoding]::ASCII)

# Compile native PrintFlowAdmin.exe using built-in Windows .NET csc.exe (zero console flash)
$ExeOutPath = Join-Path $InstallDir "PrintFlowAdmin.exe"
$CscExe = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$ExeBuilt = $false
$SafeShopIdForCs = ($ShopId -replace '[^a-zA-Z0-9_-]', '')
if (-not $SafeShopIdForCs) { $SafeShopIdForCs = "default" }
if ($CscExe) {
  try {
    if (Test-Path $ExeOutPath) { Remove-Item $ExeOutPath -Force -ErrorAction SilentlyContinue }
    $CsSource = @"
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class Program {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int MessageBox(IntPtr hWnd, string text, string caption, uint type);

  [STAThread]
  static void Main() {
    string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PrintFlowAdminPC");
    string ps1 = Path.Combine(dir, "PrintFlow-Admin-PC-App.ps1");
    string errLog = Path.Combine(dir, "launcher-error.log");
    try {
      if (!File.Exists(ps1)) {
        MessageBox(IntPtr.Zero, "PrintFlow app script missing: " + ps1 + "\nPlease re-run PrintFlow Admin PC installer.", "PrintFlow Admin PC", 0x10);
        return;
      }
      string psExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe");
      if (!File.Exists(psExe)) psExe = "powershell.exe";
      bool createdNew = true;
      Mutex mutex = null;
      try { mutex = new Mutex(true, "Local\\PrintFlowAdminPC_$SafeShopIdForCs", out createdNew); } catch { }
      try {
        var psi = new ProcessStartInfo {
          FileName = psExe,
          Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\"",
          WorkingDirectory = dir,
          UseShellExecute = false,
          CreateNoWindow = true,
          WindowStyle = ProcessWindowStyle.Hidden
        };
        var p = Process.Start(psi);
        if (p == null) {
          throw new Exception("Process.Start returned null for " + psExe);
        }
      } finally {
        if (mutex != null) { try { mutex.Dispose(); } catch { } }
      }
    } catch (Exception ex) {
      try { File.WriteAllText(errLog, ex.ToString()); } catch { }
      try { MessageBox(IntPtr.Zero, "Could not start PrintFlow Admin PC:\n\n" + ex.Message, "PrintFlow Admin PC", 0x10); } catch { }
    }
  }
}
"@
    $CsPath = Join-Path $InstallDir "PrintFlowAdmin.cs"
    [System.IO.File]::WriteAllText($CsPath, $CsSource, (New-Object System.Text.UTF8Encoding($false)))
    $cscOut = & $CscExe /nologo /target:winexe /out:"$ExeOutPath" "$CsPath" 2>&1
    if (Test-Path $ExeOutPath) {
      $ExeBuilt = $true
      Write-Host "Built native Windows executable: $ExeOutPath" -ForegroundColor Green
    } else {
      Write-Host "Note: Native .exe compile skipped ($($cscOut -join ' ')); using silent Windows Script launcher." -ForegroundColor DarkYellow
    }
  } catch {
    Write-Host "Note: Native .exe compile skipped ($($_.Exception.Message)); using silent Windows Script launcher." -ForegroundColor DarkYellow
  }
}

$LauncherCmdPath = Join-Path $InstallDir "Launch-PrintFlow-Admin-PC.cmd"
"@echo off`r`nstart `"`" /min `"$PsExeSystem`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"`r`n" | Set-Content -Path $LauncherCmdPath -Encoding ASCII

Write-Host "`nLaunching PrintFlow Admin PC Software window now..." -ForegroundColor Cyan

# Test native .exe first; if blocked by Defender/SmartScreen (port 4310 stays down), fall back to built-in wscript.exe .vbs launcher
$UseExeShortcut = $false
$RuntimeHealthy = $false
$StartupErrLog = Join-Path $InstallDir "startup-error.log"
$LauncherErrLog = Join-Path $InstallDir "launcher-error.log"

if ($ExeBuilt) {
  try {
    Start-Process -FilePath $ExeOutPath -WorkingDirectory $InstallDir -ErrorAction Stop
    for ($i = 0; $i -lt 10; $i++) {
      Start-Sleep -Milliseconds 500
      try {
        $hc = Invoke-RestMethod -Uri "http://127.0.0.1:4310/api/local/health" -TimeoutSec 1 -ErrorAction Stop
        if ($hc -and $hc.ok) {
          $RuntimeHealthy = $true
          $UseExeShortcut = $true
          break
        }
      } catch { }
      if (Test-Path $StartupErrLog) { break }
    }
  } catch {
    Write-Host "Native .exe launch note: $($_.Exception.Message)" -ForegroundColor DarkYellow
  }
}

if (-not $RuntimeHealthy -and -not (Test-Path $StartupErrLog)) {
  Write-Host "Using silent Windows Script launcher (PrintFlow Admin PC)..." -ForegroundColor Cyan
  Start-Process -FilePath "wscript.exe" -ArgumentList "//B `"$VbsLauncherPath`"" -WorkingDirectory $InstallDir
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $hc2 = Invoke-RestMethod -Uri "http://127.0.0.1:4310/api/local/health" -TimeoutSec 1 -ErrorAction Stop
      if ($hc2 -and $hc2.ok) {
        $RuntimeHealthy = $true
        break
      }
    } catch { }
    if (Test-Path $StartupErrLog) { break }
  }
}

$DesktopPath = [Environment]::GetFolderPath("Desktop")
$WshShell = New-Object -ComObject WScript.Shell

$PcAppShortcutPath = Join-Path $DesktopPath "PrintFlow Admin PC Software ($ShopName).lnk"
$Sc1 = $WshShell.CreateShortcut($PcAppShortcutPath)
if ($UseExeShortcut) {
  $Sc1.TargetPath = $ExeOutPath
  $Sc1.Arguments = ""
} else {
  $Sc1.TargetPath = "wscript.exe"
  $Sc1.Arguments = "//B `"$VbsLauncherPath`""
}
$Sc1.WorkingDirectory = $InstallDir
$Sc1.IconLocation = "$env:SystemRoot\System32\shell32.dll,16"
$Sc1.Save()

$LocalAdminUrl = "http://127.0.0.1:4310/admin?windows_app=1&shop=$([uri]::EscapeDataString($ShopId))"
$AppBrowser = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$WebShortcutPath = Join-Path $DesktopPath "PrintFlow Full Admin Portal ($ShopName).lnk"
$Sc2 = $WshShell.CreateShortcut($WebShortcutPath)
if ($AppBrowser) {
  $Sc2.TargetPath = $AppBrowser
  $Sc2.Arguments = "--app=`"$LocalAdminUrl`""
} else {
  $Sc2.TargetPath = $LocalAdminUrl
}
$Sc2.Save()

try {
  $RegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
  $StartupCmd = if ($UseExeShortcut) { "`"$ExeOutPath`"" } else { "wscript.exe //B `"$VbsLauncherPath`"" }
  Set-ItemProperty -Path $RegPath -Name "PrintFlowAdminPC_$ShopId" -Value $StartupCmd
  Write-Host "Registered PrintFlow Admin PC Software to start automatically with Windows." -ForegroundColor Green
} catch {
  Write-Host "Note: Could not register auto-startup key ($($_.Exception.Message))." -ForegroundColor DarkYellow
}

Write-Host "`nInstalled PrintFlow Full Admin PC Software cleanly!" -ForegroundColor Green
Write-Host "Install Folder      : $InstallDir"
if ($UseExeShortcut) { Write-Host "Executable App      : $ExeOutPath" } else { Write-Host "Silent Launcher     : $VbsLauncherPath" }
Write-Host "Offline+Online UI   : $LocalAdminUrl"
Write-Host "Desktop PC Software : $PcAppShortcutPath"
Write-Host "Desktop Admin Portal: $WebShortcutPath"

if ($RuntimeHealthy) {
  Write-Host "`n[OK] PrintFlow Admin PC Software is RUNNING live at $LocalAdminUrl!" -ForegroundColor Green
  Start-Sleep -Seconds 2
} else {
  Write-Host "`n[WARNING] PrintFlow Admin PC runtime did not report healthy on port 4310." -ForegroundColor Red
  if (Test-Path $StartupErrLog) {
    Write-Host "Startup Error Log:" -ForegroundColor Red
    Get-Content -Path $StartupErrLog | Write-Host -ForegroundColor Yellow
  }
  if (Test-Path $LauncherErrLog) {
    Write-Host "Launcher Error Log:" -ForegroundColor Red
    Get-Content -Path $LauncherErrLog | Write-Host -ForegroundColor Yellow
  }
  $bootLogFile = Join-Path $InstallDir "app-boot.log"
  if (Test-Path $bootLogFile) {
    Write-Host "Boot Log ($bootLogFile):" -ForegroundColor DarkYellow
    Get-Content -Path $bootLogFile | Write-Host -ForegroundColor Gray
  } else {
    Write-Host "Boot log not created - capturing PowerShell startup diagnostics..." -ForegroundColor DarkYellow
    $diagOut = Join-Path $InstallDir "diag-stdout.log"
    $diagErr = Join-Path $InstallDir "diag-stderr.log"
    try {
      $dp = Start-Process -FilePath $PsExeSystem -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$AppScriptPath`"" -WorkingDirectory $InstallDir -RedirectStandardOutput $diagOut -RedirectStandardError $diagErr -PassThru -WindowStyle Hidden
      Start-Sleep -Seconds 3
      if (-not $dp.HasExited) {
        Write-Host "Diagnostic direct launch started (PID $($dp.Id))!" -ForegroundColor Green
      }
      if (Test-Path $diagErr) {
        $errTxt = Get-Content -Path $diagErr -Raw -ErrorAction SilentlyContinue
        if ($errTxt) { Write-Host $errTxt -ForegroundColor Yellow }
      }
      if (Test-Path $diagOut) {
        $outTxt = Get-Content -Path $diagOut -Raw -ErrorAction SilentlyContinue
        if ($outTxt) { Write-Host $outTxt -ForegroundColor Gray }
      }
    } catch {
      Write-Host "Diagnostic launch failed: $($_.Exception.Message)" -ForegroundColor Red
    }
  }
  Read-Host "Press Enter to exit"
}


