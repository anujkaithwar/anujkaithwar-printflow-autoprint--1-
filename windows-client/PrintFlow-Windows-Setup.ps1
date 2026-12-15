<#
.SYNOPSIS
  PrintFlow AutoPrint — Windows Print Agent & Installer (Windows 10 / 11)
.DESCRIPTION
  Installs the PrintFlow live silent auto-print agent for a specific shop branch,
  reports real-time PC online status & printers, dispatches paid jobs directly to
  USB / Wi-Fi / LAN / Shared printers (including direct LAN IPP & RAW TCP 9100),
  and reports genuine printing/completed/error status back to the server.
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
  $ServerUrl = Read-Host "Enter PrintFlow Server URL (e.g. https://your-domain.com)"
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
  $wmiMap = @{}
  try {
    foreach ($wp in @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)) {
      if ($wp.Name) { $wmiMap[$wp.Name] = $wp }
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

    $wObj = if ($wmiMap.ContainsKey($_.Name)) { $wmiMap[$_.Name] } else { $null }
    $wo = if ($wObj) { [bool]$wObj.WorkOffline } else { $false }
    $ws = if ($wObj -and $wObj.PrinterStatus) { [int]$wObj.PrinterStatus } else { 3 }
    $st = [string]$_.PrinterStatus
    $isOffline = $wo -or ($ws -eq 7) -or ($st -match 'Offline|Error|Stopped|Paused|NotAvailable|DoorOpen|NoToner')

    @{
      name = $_.Name
      driver = $_.DriverName
      status = if ($isOffline) { "Offline" } else { $st }
      isDefault = [bool]$_.Default
      connectionType = $conn
      portName = $portName
      ipAddress = $hostAddr
      workOffline = $isOffline
      isOnline = (-not $isOffline)
      isReady = ((-not $isOffline) -and ($conn -ne "virtual"))
    }
  })
  return $list
}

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
  try {
    $proto = [Net.SecurityProtocolType]::Tls12
    try { $proto = $proto -bor [Net.SecurityProtocolType]3072 } catch { }
    try { $proto = $proto -bor [Net.SecurityProtocolType]12288 } catch { }
    [Net.ServicePointManager]::SecurityProtocol = $proto
  } catch {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
  }
  [Net.ServicePointManager]::Expect100Continue = $false
  $printerPayload = @{ pcName = $env:COMPUTERNAME; printers = $DetectedPrinters } | ConvertTo-Json -Depth 4
  $preUri = "$($ServerUrl.TrimEnd('/'))/api/agent/printers?agentKey=$([uri]::EscapeDataString($AgentKey))"
  try {
    Invoke-RestMethod -Uri $preUri -Headers @{ "X-Agent-Key" = $AgentKey } -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($printerPayload)) -TimeoutSec 10 | Out-Null
  } catch {
    $fbUri = "$($ServerUrl.TrimEnd('/'))/api/index.php?_route=$([uri]::EscapeDataString('/api/agent/printers'))&agentKey=$([uri]::EscapeDataString($AgentKey))"
    Invoke-RestMethod -Uri $fbUri -Headers @{ "X-Agent-Key" = $AgentKey } -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($printerPayload)) -TimeoutSec 10 | Out-Null
  }
  Write-Host "Synced $($DetectedPrinters.Count) Windows printer(s) to Admin Panel ($($env:COMPUTERNAME) ONLINE)." -ForegroundColor Green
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
try {
  $proto = [Net.SecurityProtocolType]::Tls12
  try { $proto = $proto -bor [Net.SecurityProtocolType]3072 } catch { }
  try { $proto = $proto -bor [Net.SecurityProtocolType]12288 } catch { }
  [Net.ServicePointManager]::SecurityProtocol = $proto
} catch {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
}
try { [Net.ServicePointManager]::Expect100Continue = $false } catch { }
Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue
Add-Type -AssemblyName ReachFramework -ErrorAction SilentlyContinue
$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAgent"
$ConfigPath = Join-Path $InstallDir "config.json"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

$cfg = Get-Content -Path $ConfigPath -Raw | ConvertFrom-Json
$pcName = $env:COMPUTERNAME
$headers = @{ "X-Agent-Key" = $cfg.agentKey; "X-PC-Name" = $pcName }

function Invoke-PrintFlowAgentApi {
  param(
    [string]$ApiPath,
    [string]$Method = "Get",
    $Body = $null,
    [int]$TimeoutSec = 12
  )
  $base = ([string]$cfg.serverUrl).Trim().TrimEnd('/')
  $normPath = if ($ApiPath.StartsWith('/')) { $ApiPath } else { "/$ApiPath" }
  $sep = if ($normPath.Contains('?')) { '&' } else { '?' }
  $keyQs = "${sep}agentKey=$([uri]::EscapeDataString([string]$cfg.agentKey))"
  $primaryUri = "$base$normPath$keyQs"
  $routeOnly = $normPath; $extraQs = ""
  $qp = $normPath.IndexOf('?')
  if ($qp -ge 0) { $routeOnly = $normPath.Substring(0, $qp); $extraQs = $normPath.Substring($qp + 1) }
  $fbUri = "$base/api/index.php?_route=$([uri]::EscapeDataString($routeOnly))"
  if ($extraQs) { $fbUri += "&$extraQs" }
  $fbUri += "&agentKey=$([uri]::EscapeDataString([string]$cfg.agentKey))"
  $callOnce = {
    param([string]$u)
    $p = @{ Uri = $u; Headers = $headers; Method = $Method; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
    if ($null -ne $Body -and $Method -ne "Get") { $p["ContentType"] = "application/json; charset=utf-8"; $p["Body"] = $Body }
    $r = Invoke-WebRequest @p
    if ([string]$r.Content -and ([string]$r.Content).TrimStart().StartsWith('<')) { throw "HTML response from $u" }
    if ([string]::IsNullOrWhiteSpace([string]$r.Content)) { return $null }
    return (([string]$r.Content) | ConvertFrom-Json)
  }
  try { return (& $callOnce $primaryUri) } catch { return (& $callOnce $fbUri) }
}

function Get-InstalledPrinterTable {
  $portMap = @{}
  try {
    foreach ($pt in @(Get-PrinterPort -ErrorAction SilentlyContinue)) {
      if ($pt.Name) { $portMap[$pt.Name] = $pt }
    }
  } catch { }
  $wmiMap = @{}
  try {
    foreach ($wp in @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)) {
      if ($wp.Name) { $wmiMap[$wp.Name] = $wp }
    }
  } catch { }
  return @(Get-Printer | Select-Object Name, DriverName, PrinterStatus, Default, PortName | ForEach-Object {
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
    $wObj = if ($wmiMap.ContainsKey($_.Name)) { $wmiMap[$_.Name] } else { $null }
    $wo = if ($wObj) { [bool]$wObj.WorkOffline } else { $false }
    $ws = if ($wObj -and $wObj.PrinterStatus) { [int]$wObj.PrinterStatus } else { 3 }
    $st = [string]$_.PrinterStatus
    $isOffline = $wo -or ($ws -eq 7) -or ($st -match 'Offline|Error|Stopped|Paused|NotAvailable|DoorOpen|NoToner')
    @{
      name = $_.Name
      driver = $_.DriverName
      status = if ($isOffline) { "Offline" } else { $st }
      isDefault = [bool]$_.Default
      connectionType = $conn
      portName = $portName
      ipAddress = $hostAddr
      workOffline = $isOffline
      isOnline = (-not $isOffline)
      isReady = ((-not $isOffline) -and ($conn -ne "virtual"))
    }
  })
}

function Sync-InstalledPrinters {
  try {
    $list = Get-InstalledPrinterTable
    $payload = @{ pcName = $pcName; printers = $list } | ConvertTo-Json -Depth 4
    $null = Invoke-PrintFlowAgentApi -ApiPath "/api/agent/printers" -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($payload)) -TimeoutSec 10
  } catch { }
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

function New-IppAttrBytes([byte]$tag, [string]$name, [byte[]]$valBytes) {
  $nb = [System.Text.Encoding]::UTF8.GetBytes($name)
  $nLen = [BitConverter]::GetBytes([uint16]$nb.Length)
  [Array]::Reverse($nLen)
  $vLen = [BitConverter]::GetBytes([uint16]$valBytes.Length)
  [Array]::Reverse($vLen)
  $ms = New-Object System.IO.MemoryStream
  $ms.WriteByte($tag)
  $ms.Write($nLen, 0, 2)
  $ms.Write($nb, 0, $nb.Length)
  $ms.Write($vLen, 0, 2)
  $ms.Write($valBytes, 0, $valBytes.Length)
  return $ms.ToArray()
}

function Build-PrintFlowIppPayload([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes, [bool]$includeExtended) {
  $ippUri = ($httpUrl -replace '^https://','ipps://' -replace '^http://','ipp://')
  $ms = New-Object System.IO.MemoryStream
  $hdr = [byte[]]@(0x02, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01)
  $ms.Write($hdr, 0, $hdr.Length)
  $ms.WriteByte(0x01)
  foreach ($pair in @(
    @(0x47, "attributes-charset", "utf-8"),
    @(0x48, "attributes-natural-language", "en"),
    @(0x45, "printer-uri", $ippUri),
    @(0x42, "requesting-user-name", "PrintFlow-$pcName"),
    @(0x42, "job-name", $jobName.Substring(0, [Math]::Min(64, $jobName.Length))),
    @(0x49, "document-format", $docFmt)
  )) {
    $b = New-IppAttrBytes ([byte]$pair[0]) ([string]$pair[1]) ([System.Text.Encoding]::UTF8.GetBytes([string]$pair[2]))
    $ms.Write($b, 0, $b.Length)
  }
  $ms.WriteByte(0x02)
  $cBytes = [BitConverter]::GetBytes([int32][Math]::Max(1, $copies))
  [Array]::Reverse($cBytes)
  $bCopies = New-IppAttrBytes 0x21 "copies" $cBytes
  $ms.Write($bCopies, 0, $bCopies.Length)
  $sidesStr = if ($duplex) { "two-sided-long-edge" } else { "one-sided" }
  $bSides = New-IppAttrBytes 0x44 "sides" ([System.Text.Encoding]::UTF8.GetBytes($sidesStr))
  $ms.Write($bSides, 0, $bSides.Length)

  if ($includeExtended) {
    $colorModeStr = if ($printerProfile -eq "standard_bw") { "monochrome" } else { "color" }
    $bColor = New-IppAttrBytes 0x44 "print-color-mode" ([System.Text.Encoding]::UTF8.GetBytes($colorModeStr))
    $ms.Write($bColor, 0, $bColor.Length)

    $pqInt = if ($printerProfile -eq "high_photo_glossy") { 5 } else { 4 }
    $pqBytes = [BitConverter]::GetBytes([int32]$pqInt)
    [Array]::Reverse($pqBytes)
    $bQual = New-IppAttrBytes 0x23 "print-quality" $pqBytes
    $ms.Write($bQual, 0, $bQual.Length)

    $mediaTypeStr = if ($printerProfile -eq "high_photo_glossy") { "photographic-glossy" } else { "stationery" }
    $bMedia = New-IppAttrBytes 0x44 "media-type" ([System.Text.Encoding]::UTF8.GetBytes($mediaTypeStr))
    $ms.Write($bMedia, 0, $bMedia.Length)
  }

  $ms.WriteByte(0x03)
  $ms.Write($fileBytes, 0, $fileBytes.Length)
  return $ms.ToArray()
}

function Send-PrintFlowIppJob([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes) {
  try {
    $payload = Build-PrintFlowIppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $true
    $resp = Invoke-WebRequest -Uri $httpUrl -Method Post -ContentType "application/ipp" -Body $payload -TimeoutSec 15 -UseBasicParsing
    if ($resp.StatusCode -lt 200 -or $resp.StatusCode -ge 300) {
      throw "IPP printer returned HTTP $($resp.StatusCode)"
    }
  } catch {
    $payloadBasic = Build-PrintFlowIppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $false
    $resp2 = Invoke-WebRequest -Uri $httpUrl -Method Post -ContentType "application/ipp" -Body $payloadBasic -TimeoutSec 15 -UseBasicParsing
    if ($resp2.StatusCode -lt 200 -or $resp2.StatusCode -ge 300) {
      throw "IPP printer returned HTTP $($resp2.StatusCode)"
    }
  }
}

function Send-PrintFlowTcp9100([string]$targetHost, [int]$port, [byte[]]$fileBytes, [int]$copies) {
  for ($c = 1; $c -le [Math]::Max(1, $copies); $c++) {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect($targetHost, $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(3500, $false)) {
      $client.Close()
      throw "Timed out connecting to RAW TCP $targetHost`:$port"
    }
    $client.EndConnect($iar)
    $stream = $client.GetStream()
    $stream.Write($fileBytes, 0, $fileBytes.Length)
    $stream.Flush()
    $stream.Close()
    $client.Close()
  }
}

function Send-PrintFlowImageDotNet([string]$filePath, [string]$printerName, [int]$copies, [bool]$landscape, [string]$printerProfile, [string]$paperSize) {
  $img = [System.Drawing.Image]::FromFile($filePath)
  try {
    $pd = New-Object System.Drawing.Printing.PrintDocument
    if (-not [string]::IsNullOrWhiteSpace($printerName)) {
      $pd.PrinterSettings.PrinterName = $printerName
    }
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
    if ($landscape -or ($img.Width -gt $img.Height)) {
      $pd.DefaultPageSettings.Landscape = $true
    }
    $pd.add_PrintPage({
      param($sender, $ev)
      $bounds = $ev.MarginBounds
      $ratio = [Math]::Min($bounds.Width / $img.Width, $bounds.Height / $img.Height)
      $w = [int]($img.Width * $ratio)
      $h = [int]($img.Height * $ratio)
      $x = [int]($bounds.X + (($bounds.Width - $w) / 2))
      $y = [int]($bounds.Y + (($bounds.Height - $h) / 2))
      $ev.Graphics.DrawImage($img, $x, $y, $w, $h)
      $ev.HasMorePages = $false
    })
    $pd.Print()
  } finally {
    $img.Dispose()
  }
}

function Find-SilentPdfExe {
  $candidates = @(
    "$env:LOCALAPPDATA\SumatraPDF\SumatraPDF.exe",
    "$env:ProgramFiles\SumatraPDF\SumatraPDF.exe",
    "${env:ProgramFiles(x86)}\SumatraPDF\SumatraPDF.exe",
    "$env:ProgramFiles\Adobe\Acrobat DC\Acrobat\Acrobat.exe",
    "${env:ProgramFiles(x86)}\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
    "$env:ProgramFiles\Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
    "${env:ProgramFiles(x86)}\Foxit Software\Foxit PDF Reader\FoxitPDFReader.exe",
    "$env:ProgramFiles\Foxit Software\Foxit PDF Reader\FoxitPDFReader.exe"
  )
  foreach ($p in $candidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  return $null
}

function Invoke-PrintFlowJob($job, [string]$localFile, [string]$targetPrinter, [bool]$isSliced = $false) {
  $ext = if ($job.fileExtension) { [string]$job.fileExtension.ToLower() } else { [IO.Path]::GetExtension($localFile).ToLower() }
  $copies = [Math]::Max(1, [int]$job.options.copies)
  $duplex = ($job.options.sides -eq "double")
  $netEp = [string]$job.networkEndpoint
  $printerProfile = Resolve-JobPrinterProfile $job
  $paperSize = if ($job.options -and $job.options.paperSize) { [string]$job.options.paperSize } else { "A4" }
  $profileTag = "[$printerProfile]"

  # 1) Direct Network Printer (IPP / RAW TCP 9100) from Shop PC if networkEndpoint configured
  if (-not [string]::IsNullOrWhiteSpace($netEp) -and ($ext -in @(".pdf", ".jpg", ".jpeg", ".png", ".txt", ".csv"))) {
    $bytes = [System.IO.File]::ReadAllBytes($localFile)
    if ($netEp -match '^socket://([^/:]+)(?::(\d+))?') {
      $h = $Matches[1]
      $pt = if ($Matches[2]) { [int]$Matches[2] } else { 9100 }
      Send-PrintFlowTcp9100 $h $pt $bytes $copies
      return "Printed via Shop PC -> RAW TCP ($h`:$pt) $profileTag"
    }
    if ($netEp -match '^(https?|ipps?)://') {
      $httpUrl = ($netEp -replace '^ipps://','https://' -replace '^ipp://','http://')
      $fmt = switch ($ext) {
        ".pdf" { "application/pdf" }
        ".jpg" { "image/jpeg" }
        ".jpeg" { "image/jpeg" }
        ".png" { "image/png" }
        default { "text/plain" }
      }
      Send-PrintFlowIppJob $httpUrl "$($job.code) $($job.originalFilename)" $fmt $copies $duplex $printerProfile $bytes
      return "Printed via Shop PC -> IPP ($httpUrl) $profileTag"
    }
  }

  # Resolve fallback Windows default printer if empty
  $resolvedPrinter = $targetPrinter
  if ([string]::IsNullOrWhiteSpace($resolvedPrinter)) {
    $def = Get-Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($def) { $resolvedPrinter = [string]$def.Name }
  }
  if (-not [string]::IsNullOrWhiteSpace($resolvedPrinter)) {
    $matchedLocal = Get-Printer -Name $resolvedPrinter -ErrorAction SilentlyContinue
    if (-not $matchedLocal) {
      $def2 = Get-Printer | Where-Object { $_.Default -eq $true -or $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
      if ($def2) { $resolvedPrinter = [string]$def2.Name }
    }
  }

  # Apply automatic Windows printer properties (PhotographicGlossy/High vs Plain/Normal) and auto-restore after print
  $prevPropState = Apply-PrinterPropertiesForJob $resolvedPrinter $printerProfile $paperSize
  if ($prevPropState) {
    Write-Host "  [PrintFlow] Applied Printer Property Profile: $printerProfile on $resolvedPrinter" -ForegroundColor DarkCyan
  }
  try {

  # 2) Images: Reliable native .NET PrintDocument (works on every USB/Wi-Fi Windows printer)
  if ($ext -in @(".jpg", ".jpeg", ".png", ".bmp", ".gif")) {
    Send-PrintFlowImageDotNet $localFile $resolvedPrinter $copies ($job.options.orientation -eq "landscape") $printerProfile $paperSize
    return "Printed image via Windows Spooler ($resolvedPrinter) $profileTag"
  }

  # 3) Plain text / CSV: Out-Printer
  if ($ext -in @(".txt", ".csv")) {
    $txtContent = Get-Content -Path $localFile -Raw
    for ($c = 1; $c -le $copies; $c++) {
      if (-not [string]::IsNullOrWhiteSpace($resolvedPrinter)) {
        $txtContent | Out-Printer -Name $resolvedPrinter
      } else {
        $txtContent | Out-Printer
      }
    }
    return "Printed text via Windows Spooler ($resolvedPrinter) $profileTag"
  }

  # 4) PDF: Try silent PDF print engine (SumatraPDF / Adobe / Foxit) -> IPP port IP -> PrintTo verb
  if ($ext -eq ".pdf") {
    $pdfExe = Find-SilentPdfExe
    if ($pdfExe) {
      if ($pdfExe -like "*SumatraPDF*") {
        $rawRange = if ($job.options -and $job.options.pageRange) { ([string]$job.options.pageRange).Trim() } else { "all" }
        $cleanRange = ($rawRange -replace '\s+', '')
        $settingsParts = @()
        if (-not $isSliced -and -not [string]::IsNullOrWhiteSpace($cleanRange) -and $cleanRange.ToLower() -ne "all" -and ($cleanRange -match '^[0-9,\-]+$')) {
          $settingsParts += $cleanRange
        }
        $settingsParts += $(if ($printerProfile -eq "standard_bw") { "monochrome" } else { "color" })
        $settingsStr = ($settingsParts -join ",")
        $rangeFlag = if ($settingsStr) { "-print-settings `"$settingsStr`" " } else { "" }
        $arg = if ($resolvedPrinter) { "-print-to `"$resolvedPrinter`" $rangeFlag-silent `"$localFile`"" } else { "-print-to-default $rangeFlag-silent `"$localFile`"" }
        for ($c = 1; $c -le $copies; $c++) {
          $proc = Start-Process -FilePath $pdfExe -ArgumentList $arg -WindowStyle Hidden -Wait -PassThru
          if ($proc.ExitCode -ne 0) { throw "SumatraPDF exit code $($proc.ExitCode)" }
        }
        return "Printed PDF via SumatraPDF ($resolvedPrinter) $profileTag"
      } else {
        for ($c = 1; $c -le $copies; $c++) {
          $arg = "/n /t `"$localFile`" `"$resolvedPrinter`""
          Start-Process -FilePath $pdfExe -ArgumentList $arg -WindowStyle Hidden -Wait
        }
        return "Printed PDF via Acrobat/Foxit ($resolvedPrinter) $profileTag"
      }
    }
    # Check if matched Windows printer has a LAN IP port we can send IPP/9100 directly
    if (-not [string]::IsNullOrWhiteSpace($resolvedPrinter)) {
      $pObj = Get-Printer -Name $resolvedPrinter -ErrorAction SilentlyContinue
      if ($pObj -and $pObj.PortName) {
        $pt = Get-PrinterPort -Name $pObj.PortName -ErrorAction SilentlyContinue
        $lanIp = if ($pt -and $pt.PrinterHostAddress) { [string]$pt.PrinterHostAddress } elseif ($pObj.PortName -match '(\d{1,3}(?:\.\d{1,3}){3})') { $Matches[1] } else { "" }
        if ($lanIp) {
          $bytes = [System.IO.File]::ReadAllBytes($localFile)
          try {
            Send-PrintFlowIppJob "http://$lanIp`:631/ipp/print" "$($job.code)" "application/pdf" $copies $duplex $printerProfile $bytes
            return "Printed PDF directly to printer IP $lanIp (IPP 631) $profileTag"
          } catch {
            Send-PrintFlowTcp9100 $lanIp 9100 $bytes $copies
            return "Printed PDF directly to printer IP $lanIp (RAW 9100) $profileTag"
          }
        }
      }
    }
  }

  # 5) Fallback Shell PrintTo / Print verb (check verb exists so we don't fake success)
  $psi = New-Object System.Diagnostics.ProcessStartInfo $localFile
  $hasPrintTo = $psi.Verbs -contains "PrintTo" -or $psi.Verbs -contains "printto"
  $hasPrint = $psi.Verbs -contains "Print" -or $psi.Verbs -contains "print"
  if (-not $hasPrintTo -and -not $hasPrint) {
    throw "No Windows silent print app (install SumatraPDF or set Network Printer IP) for $ext files"
  }
  for ($c = 1; $c -le $copies; $c++) {
    if ($hasPrintTo -and -not [string]::IsNullOrWhiteSpace($resolvedPrinter)) {
      Start-Process -FilePath $localFile -Verb PrintTo -ArgumentList "`"$resolvedPrinter`"" -WindowStyle Hidden -Wait
    } else {
      Start-Process -FilePath $localFile -Verb Print -WindowStyle Hidden -Wait
    }
  }
  return "Dispatched via Windows Print Spooler ($resolvedPrinter) $profileTag"
  } finally {
    if ($prevPropState) {
      Restore-PrinterPropertiesAfterJob $prevPropState
      if ($prevPropState.WasGlossy) {
        Write-Host "  [PrintFlow] Restored Printer ($resolvedPrinter) back to Normal Plain Paper." -ForegroundColor DarkGreen
      }
    }
  }
}

Write-Host "PrintFlow Windows Agent active on [$pcName] for [$($cfg.shopName)] ($($cfg.shopId))" -ForegroundColor Green
Write-Host "Polling $($cfg.serverUrl) every $($cfg.pollSeconds)s... Press Ctrl+C to stop."
Sync-InstalledPrinters
$loopCount = 0

while ($true) {
  try {
    $loopCount++
    if ($loopCount % 20 -eq 0) {
      Sync-InstalledPrinters
    }

    $pendingPath = "/api/agent/pending?shopId=$([uri]::EscapeDataString($cfg.shopId))&pcName=$([uri]::EscapeDataString($pcName))"
    $resp = Invoke-PrintFlowAgentApi -ApiPath $pendingPath -Method Get -TimeoutSec 15

    foreach ($job in $resp.jobs) {
      $targetPrinter = if ($job.assignedPrinter) {
        [string]$job.assignedPrinter
      } elseif ($job.options.colorMode -eq "color") {
        [string]$cfg.colorPrinter
      } else {
        [string]$cfg.bwPrinter
      }

      $jobProfile = Resolve-JobPrinterProfile $job
      Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Job $($job.code): $($job.originalFilename) -> $targetPrinter [$jobProfile]" -ForegroundColor Cyan

      try {
        # Notify server & customer UI immediately: Sent to PC -> Printing Now
        $printingBody = @{
          status = "printing"
          pcName = $pcName
          printerName = $targetPrinter
          message = "Sent to PC ($pcName) — dispatching to $targetPrinter ($jobProfile)..."
        } | ConvertTo-Json
        Invoke-RestMethod -Uri "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $printingBody -TimeoutSec 10 | Out-Null

        $safeExt = if ($job.fileExtension) { $job.fileExtension } else { ".pdf" }
        $localFile = Join-Path $TempDir "$($job.id)$safeExt"
        if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
        $fileUrl = "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/file"
        $dlResp = Invoke-WebRequest -Uri $fileUrl -Headers $headers -OutFile $localFile -PassThru -TimeoutSec 60
        $isSliced = $false
        try {
          if ($dlResp -and $dlResp.Headers) {
            $sv = $dlResp.Headers["X-PrintFlow-Sliced"]
            if ($sv -and ([string]($sv -join "")).Trim() -eq "1") { $isSliced = $true }
          }
        } catch { }

        $outcomeMsg = Invoke-PrintFlowJob $job $localFile $targetPrinter $isSliced

        $doneBody = @{
          status = "completed"
          pcName = $pcName
          printerName = $targetPrinter
          message = "$outcomeMsg ($pcName)"
        } | ConvertTo-Json
        Invoke-RestMethod -Uri "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $doneBody -TimeoutSec 10 | Out-Null
        Write-Host "  -> Printed: $($job.code) [$outcomeMsg]" -ForegroundColor Green

        if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
      } catch {
        $errTxt = [string]$_.Exception.Message
        Write-Host "  -> PRINT ERROR on $($job.code): $errTxt" -ForegroundColor Red
        try {
          $errBody = @{
            status = "error"
            pcName = $pcName
            printerName = $targetPrinter
            message = $errTxt
          } | ConvertTo-Json
          Invoke-RestMethod -Uri "$($cfg.serverUrl)/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $errBody -TimeoutSec 10 | Out-Null
        } catch { }
      }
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
