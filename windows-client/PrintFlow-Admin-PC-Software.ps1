<#
.SYNOPSIS
  PrintFlow AutoPrint — Full Admin PC Software Installer & Offline+Online Runtime (Windows 10/11)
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
Write-Host "  PrintFlow Admin PC Software (Online + Offline) — Windows 10/11" -ForegroundColor Cyan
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
$ConfigObj | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8

# Download Full Offline Web Bundle + Initial Data Snapshot so Admin Portal runs offline immediately
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $bundleZip = Join-Path $InstallDir "web-dist.zip"
  $hdrs = @{ "X-Agent-Key" = $AgentKey }
  Write-Host "Downloading Offline Admin Web Bundle from $ServerUrl..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri "$ServerUrl/api/agent/offline-bundle" -Headers $hdrs -OutFile $bundleZip -TimeoutSec 45
  if ((Test-Path $bundleZip) -and ((Get-Item $bundleZip).Length -gt 2048)) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    if (Test-Path $WebDistDir) { Remove-Item $WebDistDir -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force -Path $WebDistDir | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($bundleZip, $WebDistDir)
    Write-Host "Offline Admin Web Portal extracted to: $WebDistDir" -ForegroundColor Green
  }
} catch {
  Write-Host "Note: Offline Web Bundle fetch skipped ($($_.Exception.Message)); will retry automatically when online." -ForegroundColor DarkYellow
}

try {
  $hdrs = @{ "X-Agent-Key" = $AgentKey }
  $snapJson = Invoke-WebRequest -Uri "$ServerUrl/api/agent/offline-snapshot?shopId=$([uri]::EscapeDataString($ShopId))" -Headers $hdrs -TimeoutSec 20
  if ($snapJson -and $snapJson.Content) {
    $snapJson.Content | Set-Content -Path (Join-Path $InstallDir "offline-snapshot.json") -Encoding UTF8
    Write-Host "Initial Offline Sync Snapshot cached locally." -ForegroundColor Green
  }
} catch {
  Write-Host "Note: Snapshot cache deferred until live server connection." -ForegroundColor DarkYellow
}

$SharedHelperScript = @'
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
    if ($portName -match 'PORTPROMPT|FILE:|NUL:|SHRFAX|Microsoft\.Office' -or $_.DriverName -match 'PDF|XPS|OneNote|Fax|Document Writer') { $conn = "virtual" }
    elseif ($portName -match '^USB\d*|^DOT4|USBPRINT') { $conn = "usb" }
    elseif ($portName -match '^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|^HPWSD|ipp|airprint|wifi|wlan') { $conn = "wifi" }
    elseif ($hostAddr -or $portName -match '^IP_|^TCPIP|^9100|^LPR|Standard TCP') { $conn = "lan" }
    elseif ($portName -match '^BTH|Bluetooth') { $conn = "bluetooth" }
    elseif ($portName -match '^\\\\') { $conn = "shared" }

    $workOffline = if ($cimObj -and $null -ne $cimObj.WorkOffline) { [bool]$cimObj.WorkOffline } else { $false }
    $statusStr = [string]$_.PrinterStatus
    $statusBlocked = ($statusStr -match 'Offline|Error|Paused|NotAvailable|PaperOut|PaperJam|Stopped|DoorOpen')

    $netOnline = $true
    if (($conn -eq "lan" -or $conn -eq "wifi") -and $hostAddr) {
      try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $ar = $tcp.BeginConnect($hostAddr, 9100, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne(260, $false)) { $tcp.EndConnect($ar); $netOnline = $true }
        else {
          $tcp.Close()
          $tcp631 = New-Object System.Net.Sockets.TcpClient
          $ar631 = $tcp631.BeginConnect($hostAddr, 631, $null, $null)
          if ($ar631.AsyncWaitHandle.WaitOne(260, $false)) { $tcp631.EndConnect($ar631); $netOnline = $true }
          else { $netOnline = $false }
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

function Apply-PrinterPropertiesForJob([string]$printerName, [string]$printerProfile) {
  if ([string]::IsNullOrWhiteSpace($printerName)) { return "" }
  try {
    $lps = New-Object System.Printing.LocalPrintServer
    $pq = $lps.GetPrintQueue($printerName)
    if (-not $pq) { return "" }
    $pt = if ($pq.UserPrintTicket) { $pq.UserPrintTicket } else { $pq.DefaultPrintTicket }
    if (-not $pt) { return "" }
    if ($printerProfile -eq "high_photo_glossy") {
      try { $pt.PageMediaType = [System.Printing.PageMediaType]::PhotographicGlossy } catch { }
      try { $pt.OutputQuality = [System.Printing.OutputQuality]::Photographic } catch {
        try { $pt.OutputQuality = [System.Printing.OutputQuality]::High } catch { }
      }
      try { $pt.OutputColor = [System.Printing.OutputColor]::Color } catch { }
    } elseif ($printerProfile -eq "standard_color") {
      try { $pt.PageMediaType = [System.Printing.PageMediaType]::Plain } catch { }
      try { $pt.OutputQuality = [System.Printing.OutputQuality]::Normal } catch { }
      try { $pt.OutputColor = [System.Printing.OutputColor]::Color } catch { }
    } else {
      try { $pt.PageMediaType = [System.Printing.PageMediaType]::Plain } catch { }
      try { $pt.OutputQuality = [System.Printing.OutputQuality]::Normal } catch { }
      try { $pt.OutputColor = [System.Printing.OutputColor]::Monochrome } catch { }
    }
    $pq.UserPrintTicket = $pt
    $pq.Commit()
    return $printerProfile
  } catch {
    return ""
  }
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

  $null = Apply-PrinterPropertiesForJob $resolved $printerProfile

  if ($ext -in @(".jpg", ".jpeg", ".png", ".bmp", ".gif")) {
    Send-ImagePrint $localFile $resolved $copies ($job.options -and $job.options.orientation -eq "landscape") $printerProfile $paperSize
    return "Printed image ($resolved) $profileTag"
  }
  if ($ext -in @(".txt", ".csv")) {
    $txt = Get-Content -Path $localFile -Raw
    for ($c = 1; $c -le $copies; $c++) {
      if ($resolved) { $txt | Out-Printer -Name $resolved } else { $txt | Out-Printer }
    }
    return "Printed text ($resolved) $profileTag"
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
        return "Printed PDF via SumatraPDF ($resolved) $profileTag"
      } else {
        for ($c = 1; $c -le $copies; $c++) {
          Start-Process -FilePath $exe -ArgumentList "/n /t `"$localFile`" `"$resolved`"" -WindowStyle Hidden -Wait
        }
        return "Printed PDF via Reader ($resolved) $profileTag"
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
            return "Printed PDF direct IPP ($lanIp) $profileTag"
          } catch {
            Send-Tcp9100 $lanIp 9100 $bytes $copies
            return "Printed PDF direct TCP 9100 ($lanIp) $profileTag"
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
  return "Printed via Windows Spooler ($resolved) $profileTag"
}
'@
$HelperScriptPath = Join-Path $InstallDir "PrintFlow-Helpers.ps1"
$SharedHelperScript | Set-Content -Path $HelperScriptPath -Encoding UTF8

$AppScript = @'
$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.Windows.Forms.Application]::EnableVisualStyles()
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAdminPC"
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

$cfg = Get-Content -Path $ConfigPath -Raw | ConvertFrom-Json
$pcName = $env:COMPUTERNAME
$localPort = if ($cfg.localPort) { [int]$cfg.localPort } else { 4310 }
$cdpPort = if ($cfg.cdpPort) { [int]$cfg.cdpPort } else { 9222 }
$localBaseUrl = "http://127.0.0.1:$localPort"

$shared = [hashtable]::Synchronized(@{
  Running = $true
  AutoPrint = if ($null -ne $cfg.autoPrintEnabled) { [bool]$cfg.autoPrintEnabled } else { $true }
  SoundAlerts = if ($null -ne $cfg.soundAlerts) { [bool]$cfg.soundAlerts } else { $true }
  Connected = $false
  ServerUrl = [string]$cfg.serverUrl
  ShopId = [string]$cfg.shopId
  ShopName = [string]$cfg.shopName
  AgentKey = [string]$cfg.agentKey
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
  Logs = (New-Object System.Collections.Concurrent.ConcurrentQueue[psobject])
  JobEvents = (New-Object System.Collections.Concurrent.ConcurrentQueue[psobject])
  PayEvents = (New-Object System.Collections.Concurrent.ConcurrentQueue[psobject])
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

        $proxiedOk = $false
        if ($activeServer) {
          try {
            $upReq = [System.Net.HttpWebRequest]::Create("$activeServer$rawUrl")
            $upReq.Method = $method
            $upReq.Timeout = 12000
            $upReq.ReadWriteTimeout = 20000
            $upReq.AllowAutoRedirect = $false
            if ($req.ContentType) { $upReq.ContentType = $req.ContentType }
            foreach ($hk in @("Authorization", "X-Agent-Key", "X-Customer-Token")) {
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
            $shared.Connected = $true
            $msOut = New-Object System.IO.MemoryStream
            $upStream = $upResp.GetResponseStream()
            $upStream.CopyTo($msOut)
            $respBytes = $msOut.ToArray()
            $upRespType = if ($upResp.ContentType) { $upResp.ContentType } else { "application/json; charset=utf-8" }
            $upResp.Close()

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
            shops = @($shopList | ForEach-Object { @{ id = $_.id; slug = $_.slug; shopName = $_.settings.shopName; ownerPasswordConfigured = [bool]$_.ownerPasswordHash } })
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/offline-snapshot") {
          if ($snap) { Write-HttpJson $ctx 200 $snap } else { Write-HttpJson $ctx 503 @{ error = "No offline snapshot cached yet." } }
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
          }
          continue
        }
        if ($pathOnly -eq "/api/admin/customers") {
          Write-HttpJson $ctx 200 @{ customers = if ($snap -and $snap.customers) { @($snap.customers) } else { @() } }
          continue
        }
        if ($pathOnly -eq "/api/admin/integration-status") {
          Write-HttpJson $ctx 200 @{
            whatsappCloudConfigured = $false
            webhooksConfigured = $false
            offlineRuntime = $true
            storage = "local-pc-offline"
            runtime = "Windows Admin PC Software (Offline+Online)"
          }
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
        if ($pathOnly -eq "/api/admin/settings" -and $method -eq "PUT" -and $reqBodyBytes) {
          $bodyObj = ([System.Text.Encoding]::UTF8.GetString($reqBodyBytes)) | ConvertFrom-Json
          $sId = if ($bodyObj.shopId) { [string]$bodyObj.shopId } else { [string]$shared.ShopId }
          $null = Add-OutboxMutation "update_settings" $sId $bodyObj
          Write-HttpJson $ctx 200 @{ ok = $true; offlineQueued = $true; settings = $bodyObj }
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

  function Push-Log([string]$lvl, [string]$txt) {
    $shared.Logs.Enqueue([PSCustomObject]@{ Time = (Get-Date -Format "HH:mm:ss"); Level = $lvl; Message = $txt })
  }
  function Push-JobEvent([string]$code, [string]$file, [string]$printer, [string]$status, [string]$detail) {
    $shared.JobEvents.Enqueue([PSCustomObject]@{
      Time = (Get-Date -Format "HH:mm:ss"); Code = $code; File = $file; Printer = $printer; Status = $status; Detail = $detail
    })
  }

  # Windows Edge/Chrome CDP WebSocket Helper for Main Admin Guided Form Automation
  $script:CdpMsgId = 100
  function Ensure-AutomationBrowser([int]$port, [string]$profileDir, [string]$startUrl) {
    try {
      $tabs = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 2
      if ($tabs -and $tabs.Count -gt 0) { return $tabs }
    } catch { }
    $browser = @(
      "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if (-not $browser) { throw "Microsoft Edge or Google Chrome not found on this PC." }
    New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
    $argList = "--remote-debugging-port=$port --user-data-dir=`"$profileDir`" --no-first-run --new-window `"$startUrl`""
    Start-Process -FilePath $browser -ArgumentList $argList | Out-Null
    Start-Sleep -Seconds 3
    return (Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 4)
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

  $activeRunStates = @{}
  $cdpProfileDir = Join-Path $InstallDir "AutomationBrowserProfile"

  function Inspect-AutomationBrowserPage($inspReq, [string]$baseServer, $hdrs) {
    if (-not $inspReq -or -not $inspReq.requestId) { return }
    $reqId = [string]$inspReq.requestId
    $ws = $null
    try {
      $fallbackUrl = if ($inspReq.targetUrl) { [string]$inspReq.targetUrl } else { "about:blank" }
      $tabs = Ensure-AutomationBrowser $cdpPort $cdpProfileDir $fallbackUrl
      $targetTab = $tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" } | Select-Object -First 1
      if (-not $targetTab) {
        $targetTab = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/new?$([uri]::EscapeDataString($fallbackUrl))" -Method Put -TimeoutSec 4
      }
      if (-not $targetTab -or -not $targetTab.webSocketDebuggerUrl) { throw "Browser CDP debugger socket unavailable." }
      $ws = Connect-CdpWebSocket ([string]$targetTab.webSocketDebuggerUrl)
      $null = Invoke-CdpCommand $ws "Page.enable" @{}

      if ($inspReq.targetUrl -and ([string]$targetTab.url -eq "about:blank" -or [string]$targetTab.url -like "chrome://*" -or [string]$targetTab.url -like "edge://*")) {
        $null = Invoke-CdpCommand $ws "Page.navigate" @{ url = [string]$inspReq.targetUrl }
        Start-Sleep -Seconds 3
      }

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
    if (/father|husband|guardian|पिता|पति/.test(s)) return 'father_name';
    if (/mother|माता/.test(s)) return 'mother_name';
    if (/aadhar|aadhaar|uid|आधार/.test(s)) return 'aadhaar_number';
    if (/dob|birth|जन्म/.test(s)) return 'dob';
    if (/mobile|phone|मोबाइल/.test(s)) return 'customerPhone';
    if (/email|mail|ईमेल/.test(s)) return 'email';
    if (/income|aay|आय/.test(s)) return 'annual_income';
    if (/caste|jati|जाति/.test(s)) return 'casteName';
    if (/ifsc/.test(s)) return 'ifsc_code';
    if (/account|khata|खाता/.test(s)) return 'bank_account';
    if (/pin|पिन/.test(s)) return 'pincode';
    if (/address|addr|mohalla|village|पता/.test(s)) return 'address';
    if (/tehsil|तहसील/.test(s)) return 'tehsil';
    if (/district|जिला/.test(s)) return 'district';
    if (/first/.test(s)) return 'first_name';
    if (/school|college|inst|संस्थान/.test(s)) return 'instituteName';
    if (/roll/.test(s)) return 'roll_number';
    if (/name|applicant|प्रार्थी|आवेदक/.test(s)) return 'customerName';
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
    fields.push({
      tagName: el.tagName.toLowerCase(),
      inputType: (el.type || el.tagName).toLowerCase(),
      label: lbl,
      selector: sel,
      nameAttr: el.name || '',
      idAttr: el.id || '',
      placeholder: el.placeholder || '',
      suggestedSourceKey: guessKey(lbl + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || ''))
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
        $inspBody = @{
          requestId = $reqId
          pageTitle = $parsed.pageTitle
          pageUrl = $parsed.pageUrl
          fields = @($parsed.fields)
          detectedCaptchaSelector = $parsed.detectedCaptchaSelector
          detectedSubmitSelector = $parsed.detectedSubmitSelector
          detectedFileSelectors = @($parsed.detectedFileSelectors)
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
    $targetUrl = if ($tpl.loginUrl) { [string]$tpl.loginUrl } elseif ($tpl.portalUrl) { [string]$tpl.portalUrl } else { [string]$run.portalUrl }
    if (-not $runId -or -not $targetUrl) { return }

    if (-not $activeRunStates.ContainsKey($runId)) {
      $activeRunStates[$runId] = @{ LastStage = ""; WsUrl = ""; LoginAttempted = $false; OtpChecked = $false; FilledDone = $false }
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
      $tabs = Ensure-AutomationBrowser $cdpPort $cdpProfileDir $targetUrl
      $targetTab = $tabs | Where-Object { $_.type -eq "page" -and $_.url -notlike "devtools://*" } | Select-Object -First 1
      if (-not $targetTab) {
        $targetTab = Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/new?$([uri]::EscapeDataString($targetUrl))" -Method Put -TimeoutSec 4
      }
      if (-not $targetTab -or -not $targetTab.webSocketDebuggerUrl) { throw "Browser CDP debugger socket unavailable." }
      $ws = Connect-CdpWebSocket ([string]$targetTab.webSocketDebuggerUrl)
      $null = Invoke-CdpCommand $ws "Page.enable" @{}
      $null = Invoke-CdpCommand $ws "DOM.enable" @{}

      $jsUserSel = ([string]$tpl.usernameSelector) | ConvertTo-Json -Compress
      $jsPassSel = ([string]$tpl.passwordSelector) | ConvertTo-Json -Compress
      $jsCapSel = ([string]$tpl.captchaSelector) | ConvertTo-Json -Compress
      $jsLoginBtnSel = ([string]$tpl.loginSubmitSelector) | ConvertTo-Json -Compress
      $jsSubmitBtnSel = ([string]$tpl.submitButtonSelector) | ConvertTo-Json -Compress
      $jsUserVal = if ($authMode -eq "otp_only" -and -not $tpl.portalUsername) { ([string]$run.customerPhone) | ConvertTo-Json -Compress } else { ([string]$tpl.portalUsername) | ConvertTo-Json -Compress }
      $jsPassVal = ([string]$tpl.portalPassword) | ConvertTo-Json -Compress

      # Stage 1: Direct Form Mode OR Open Portal + Login Credentials
      if ($st -eq "queued_for_pc" -or ($st -eq "opening_portal" -and -not $state.LoginAttempted)) {
        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "opening_portal"
          statusMessage = "Opening portal URL in Edge/Chrome via PrintFlow PC Automation..."
          logMessage = "Opening portal URL ($authMode) via PrintFlow PC Automation..."
          logLevel = "info"
        }
        $curTabUrl = [string]$targetTab.url
        if ($authMode -ne "direct_form" -or $curTabUrl -eq "about:blank" -or $curTabUrl -like "chrome://*" -or $curTabUrl -like "edge://*") {
          $null = Invoke-CdpCommand $ws "Page.navigate" @{ url = $targetUrl }
          Start-Sleep -Seconds 3
        }
        $state.LoginAttempted = $true

        if ($authMode -eq "direct_form") {
          $st = "filling_fields"
        } else {
          Post-AutomationUpdate $baseServer $hdrs $runId @{
            status = "filling_login"
            statusMessage = "Filling Portal Login / Mobile ID..."
            logMessage = "Filling Portal Login / Mobile ID..."
            logLevel = "info"
          }
          $jsLoginFill = @"
(() => {
  $jsSafePickHelper
  const u = pick($jsUserSel) || document.querySelector('input[type="text"][name*="user" i],input[id*="user" i],input[name*="login" i],input[name*="mobile" i]');
  const p = pick($jsPassSel) || document.querySelector('input[type="password"]');
  const okU = setNativeVal(u, $jsUserVal);
  const okP = $jsPassVal ? setNativeVal(p, $jsPassVal) : false;
  const capImg = pick($jsCapSel) || document.querySelector('img[id*="captcha" i],img[src*="captcha" i],img[alt*="captcha" i],canvas[id*="captcha" i]');
  let rect = null;
  if (capImg) {
    const r = capImg.getBoundingClientRect();
    if (r.width > 10 && r.height > 10) rect = { x: r.left, y: r.top, width: r.width, height: r.height, scale: window.devicePixelRatio || 1 };
  }
  return JSON.stringify({ okU, okP, hasCaptcha: Boolean(capImg), rect });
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
            Post-AutomationUpdate $baseServer $hdrs $runId @{
              status = "waiting_captcha"
              statusMessage = "CAPTCHA captured — waiting for Main Admin to read & submit CAPTCHA."
              captchaPreviewBase64 = $capDataUrl
              logMessage = "CAPTCHA captured! Waiting for Main Admin to read & submit CAPTCHA."
              logLevel = "warn"
            }
            Push-Log "INFO" "Automation [$($run.runCode)] paused for Admin CAPTCHA input."
            return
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
                statusMessage = "OTP verification active — waiting for Main Admin to enter OTP."
                logMessage = "OTP verification prompt detected. Waiting for Main Admin OTP."
                logLevel = "warn"
              }
              Push-Log "INFO" "Automation [$($run.runCode)] waiting for Admin OTP."
              return
            }
            $st = "filling_login"
          }
        }
      }

      # Stage 2: Admin submitted CAPTCHA -> inject into portal & click Login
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
            statusMessage = "OTP verification detected on portal — waiting for Main Admin to enter OTP."
            logMessage = "OTP verification detected on portal. Waiting for Main Admin to enter OTP."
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

      # Stage 4: Service Selection + Self-Healing Bilingual Form Fill + Multi-File Staging -> Pause at Admin Submit Gate
      if (($st -in @("filling_login", "selecting_service", "filling_fields")) -and -not $state.FilledDone) {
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
          if ($svcRes -and $svcRes.result.value) { Start-Sleep -Seconds 2 }
        }

        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "filling_fields"
          statusMessage = "Auto-filling Hindi/English form fields (with self-healing label matcher)..."
          logMessage = "Filling Hindi/English form fields via selector & heuristic label matching..."
          logLevel = "info"
        }
        $prepJson = ($run.preparedData | ConvertTo-Json -Depth 8 -Compress)
        $mapsJson = (@($tpl.fieldMappings) | ConvertTo-Json -Depth 6 -Compress)
        $jsFillAll = @"
(() => {
  $jsSafePickHelper
  const data = $prepJson || {};
  const maps = $mapsJson || [];
  const visibleControls = Array.from(document.querySelectorAll('input, select, textarea')).filter(el => {
    const tp = (el.type || '').toLowerCase();
    if (tp === 'hidden' || tp === 'submit' || tp === 'button' || tp === 'file') return false;
    const r = el.getBoundingClientRect();
    return r.width > 8 && r.height > 8;
  });
  const labelTextFor = (el) => {
    let txt = '';
    if (el.id) {
      const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (l) txt += ' ' + (l.innerText || '');
    }
    const p = el.closest('tr, .form-group, .row, div');
    if (p) {
      const pl = p.querySelector('label, th, span');
      if (pl && (pl.innerText || '').length < 90) txt += ' ' + pl.innerText;
    }
    return (txt + ' ' + (el.placeholder || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
  };
  const heuristicPick = (m) => {
    const tokens = String((m.portalLabel || '') + ' ' + (m.sourceKey || '')).toLowerCase().split(/[\s\/,_()-]+/).filter(t => t.length >= 3);
    for (const el of visibleControls) {
      const haystack = labelTextFor(el);
      if (tokens.some(tk => haystack.includes(tk))) return el;
    }
    return null;
  };
  let filledCount = 0;
  for (const m of maps) {
    let val = '';
    if (m.sourceKey === 'customerName') val = data.customerName || '';
    else if (m.sourceKey === 'customerPhone') val = data.customerPhone || '';
    else val = data[m.sourceKey] || '';
    if (!val && m.staticValue) val = m.staticValue;
    if (!val) continue;
    const el = pick(m.portalSelector || m.selector) || heuristicPick(m);
    if (!el) continue;
    if (el.tagName === 'SELECT') {
      const opt = Array.from(el.options).find(o => o.value === val || o.text.toLowerCase().includes(String(val).toLowerCase()));
      if (opt) {
        setNativeVal(el, opt.value);
        filledCount++;
      }
    } else if (el.type === 'checkbox') {
      const want = /^(true|1|yes|on)$/i.test(String(val));
      if (el.checked !== want) { el.click(); }
      filledCount++;
    } else if (el.type === 'radio') {
      const radios = document.querySelectorAll('input[type="radio"][name="' + el.name + '"]');
      for (const rd of radios) {
        if (String(rd.value).toLowerCase() === String(val).toLowerCase()) { rd.click(); filledCount++; break; }
      }
    } else {
      setNativeVal(el, val);
      filledCount++;
    }
  }
  return filledCount;
})()
"@
        $fillCountRes = Invoke-CdpCommand $ws "Runtime.evaluate" @{ expression = $jsFillAll; returnByValue = $true }
        $filledN = if ($fillCountRes -and $fillCountRes.result.value) { [int]$fillCountRes.result.value } else { 0 }

        # Stage Self-Made Swaghoshna PDF + Extra Attachments -> Try Auto-Attaching to Portal File Inputs
        $runFolder = Join-Path $AutomationTempDir ([string]$run.runCode)
        New-Item -ItemType Directory -Force -Path $runFolder | Out-Null
        $stagedMsg = "Filled $filledN field(s)."
        $stagedFiles = @()

        if ($run.generatedDocBase64) {
          $pdfName = if ($run.generatedDocName) { [IO.Path]::GetFileName([string]$run.generatedDocName) } else { "Swaghoshna_Self_Declaration.pdf" }
          $localPdfPath = Join-Path $runFolder $pdfName
          $b64Clean = ([string]$run.generatedDocBase64) -replace '^data:[^;]+;base64,', ''
          [IO.File]::WriteAllBytes($localPdfPath, [Convert]::FromBase64String($b64Clean))
          $stagedFiles += @{ Path = $localPdfPath; Selector = $(if ($tpl.selfDeclarationUploadSelector) { [string]$tpl.selfDeclarationUploadSelector } else { "input[type='file']" }) }
        }
        if ($run.extraAttachments) {
          foreach ($att in @($run.extraAttachments)) {
            if (-not $att -or -not $att.base64) { continue }
            $attName = [IO.Path]::GetFileName([string]$att.filename)
            if (-not $attName) { $attName = "Attachment_$(Get-Random).pdf" }
            $attPath = Join-Path $runFolder $attName
            $attB64 = ([string]$att.base64) -replace '^data:[^;]+;base64,', ''
            [IO.File]::WriteAllBytes($attPath, [Convert]::FromBase64String($attB64))
            $stagedFiles += @{ Path = $attPath; Selector = $(if ($att.targetSelector) { [string]$att.targetSelector } else { "" }) }
          }
        }
        if ($stagedFiles.Count -gt 0) {
          $stagedMsg += " Staged $($stagedFiles.Count) document(s) at $runFolder."
          try {
            $docRoot = Invoke-CdpCommand $ws "DOM.getDocument" @{ depth = 2 }
            if ($docRoot -and $docRoot.root) {
              $attachedCount = 0
              foreach ($sf in $stagedFiles) {
                $selToUse = if ($sf.Selector) { $sf.Selector } else { "input[type='file']" }
                $qRes = Invoke-CdpCommand $ws "DOM.querySelector" @{ nodeId = $docRoot.root.nodeId; selector = $selToUse }
                if ($qRes -and $qRes.nodeId -gt 0) {
                  $null = Invoke-CdpCommand $ws "DOM.setFileInputFiles" @{ nodeId = $qRes.nodeId; files = @($sf.Path) }
                  $attachedCount++
                }
              }
              if ($attachedCount -gt 0) { $stagedMsg += " Auto-attached $attachedCount file(s) to portal inputs." }
            }
          } catch { }
        }

        $state.FilledDone = $true
        Post-AutomationUpdate $baseServer $hdrs $runId @{
          status = "awaiting_admin_submit_permission"
          statusMessage = "$stagedMsg Pausing for Main Admin final review & submit approval."
          stagingFolderPath = $runFolder
          logMessage = "$stagedMsg Pausing cleanly — verify portal browser & click 'Grant Final Permission & Submit' in Admin Panel."
          logLevel = "ok"
        }
        Push-Log "OK" "Automation [$($run.runCode)] filled form & staged docs — awaiting Admin final submit approval."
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
        $printers = Get-PrintFlowPrinterPayload
        $readyPrinters = @($printers | Where-Object { $_.isReady -eq $true })
        $shared.PrinterCount = $printers.Count
        $shared.ReadyPrinterCount = $readyPrinters.Count
        $payload = @{ pcName = $pcName; printers = $printers } | ConvertTo-Json -Depth 4
        Invoke-RestMethod -Uri "$activeServer/api/agent/printers" -Headers $headers -Method Post -ContentType "application/json" -Body $payload -TimeoutSec 10 | Out-Null
        Push-Log "OK" "Synced $($readyPrinters.Count) ready / $($printers.Count) total Windows printer(s)"
      }

      # Two-Way Outbox Sync & Snapshot Cache Refresh when Connected
      if ($shared.SyncOutboxNow -or ($tick % 10 -eq 0)) {
        $shared.SyncOutboxNow = $false
        if (Test-Path $OutboxPath) {
          $rawOb = Get-Content -Path $OutboxPath -Raw -Encoding UTF8
          $obArr = if ($rawOb) { @($rawOb | ConvertFrom-Json) } else { @() }
          if ($obArr.Count -gt 0) {
            $syncBody = @{ pcName = $pcName; mutations = $obArr } | ConvertTo-Json -Depth 12 -Compress
            $syncRes = Invoke-RestMethod -Uri "$activeServer/api/agent/offline-sync" -Headers $headers -Method Post -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($syncBody)) -TimeoutSec 15
            if ($syncRes -and $syncRes.ok) {
              $appliedSet = @{}
              foreach ($aid in @($syncRes.appliedIds)) { $appliedSet[[string]$aid] = $true }
              $rem = @($obArr | Where-Object { -not $appliedSet.ContainsKey([string]$_.mutationId) })
              if ($rem.Count -eq 0) { Remove-Item $OutboxPath -Force -ErrorAction SilentlyContinue }
              else { $rem | ConvertTo-Json -Depth 12 | Set-Content -Path $OutboxPath -Encoding UTF8 }
              $shared.OutboxCount = $rem.Count
              if ($syncRes.snapshot) {
                $syncRes.snapshot | ConvertTo-Json -Depth 12 -Compress | Set-Content -Path $SnapshotPath -Encoding UTF8
              }
              Push-Log "OK" "Two-way Sync: pushed $($appliedSet.Count) offline change(s) to live server!"
            }
          }
        }
        if ($tick % 30 -eq 0) {
          try {
            $snapResp = Invoke-WebRequest -Uri "$activeServer/api/agent/offline-snapshot?shopId=$([uri]::EscapeDataString($activeShopId))" -Headers $headers -TimeoutSec 15 -UseBasicParsing
            if ($snapResp.StatusCode -eq 200 -and $snapResp.Content) {
              $snapResp.Content | Set-Content -Path $SnapshotPath -Encoding UTF8
            }
          } catch { }
        }
      }

      if ($shared.AutoPrint) {
        $pendingUrl = "$activeServer/api/agent/pending?shopId=$([uri]::EscapeDataString($activeShopId))&pcName=$([uri]::EscapeDataString($pcName))"
        $resp = Invoke-RestMethod -Uri $pendingUrl -Headers $headers -Method Get -TimeoutSec 12
        $shared.Connected = $true
        $shared.LastSync = (Get-Date -Format "HH:mm:ss")
        $shared.LastError = ""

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
          Push-JobEvent $job.code $job.originalFilename $targetPrinter "Printing" "Profile: $jobProfile — downloading..."
          Push-Log "INFO" "Dispatching $($job.code) ($($job.originalFilename)) -> $targetPrinter [$jobProfile]"
          try {
            $pBody = @{ status = "printing"; pcName = $pcName; printerName = $targetPrinter; message = "Sent to PC ($pcName) — printing on $targetPrinter ($jobProfile)..." } | ConvertTo-Json
            Invoke-RestMethod -Uri "$activeServer/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $pBody -TimeoutSec 10 | Out-Null

            $safeExt = if ($job.fileExtension) { $job.fileExtension } else { ".pdf" }
            $localFile = Join-Path $TempDir "$($job.id)$safeExt"
            if (Test-Path $localFile) { Remove-Item $localFile -Force -ErrorAction SilentlyContinue }
            $dlResp = Invoke-WebRequest -Uri "$activeServer/api/agent/jobs/$($job.id)/file" -Headers $headers -OutFile $localFile -PassThru -TimeoutSec 60
            $isSliced = $false
            try { if ($dlResp.Headers["X-PrintFlow-Sliced"] -eq "1") { $isSliced = $true } } catch { }

            $outcome = Print-JobFileLocal $job $localFile $targetPrinter $isSliced $pcName
            $doneBody = @{ status = "completed"; pcName = $pcName; printerName = $targetPrinter; message = "$outcome ($pcName)" } | ConvertTo-Json
            Invoke-RestMethod -Uri "$activeServer/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $doneBody -TimeoutSec 10 | Out-Null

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
              Invoke-RestMethod -Uri "$activeServer/api/agent/jobs/$($job.id)/status" -Headers $headers -Method Post -ContentType "application/json" -Body $eBody -TimeoutSec 10 | Out-Null
            } catch { }
          }
        }
      } else {
        $hbBody = @{ pcName = $pcName } | ConvertTo-Json
        Invoke-RestMethod -Uri "$activeServer/api/agent/heartbeat" -Headers $headers -Method Post -ContentType "application/json" -Body $hbBody -TimeoutSec 10 | Out-Null
        $shared.Connected = $true
        $shared.LastSync = "$(Get-Date -Format 'HH:mm:ss') (Paused)"
      }

      # Poll Main-Admin Guided Form Automation Queue + Live DOM Inspect Scanner
      if ($tick % 2 -eq 0) {
        try {
          $autoResp = Invoke-RestMethod -Uri "$activeServer/api/agent/automation/pending" -Headers $headers -Method Get -TimeoutSec 10
          if ($autoResp -and $autoResp.inspectRequest) {
            Inspect-AutomationBrowserPage $autoResp.inspectRequest $activeServer $headers
          }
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
$lblTitle.Text = "PrintFlow Admin PC Software — $($cfg.shopName) (Online + Offline)"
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
$lblLastPay.Text = "Full Offline+Online Admin Runtime Ready ($localBaseUrl/admin) — Waiting for jobs or offline prints"
$lblLastPay.ForeColor = [System.Drawing.Color]::FromArgb(51, 65, 85)
$lblLastPay.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
$lblLastPay.Dock = "Fill"
$lblLastPay.TextAlign = "MiddleLeft"
$payBannerPanel.Controls.Add($lblLastPay)

$split = New-Object System.Windows.Forms.SplitContainer
$split.Dock = "Fill"
$split.Orientation = "Horizontal"
$split.SplitterDistance = 240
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
$tray.Text = "PrintFlow Admin PC Software ($($cfg.shopName))"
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

$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 400
$uiTimer.Add_Tick({
  if ($shared.Connected) {
    $lblStatusBadge.Text = if ($shared.AutoPrint) { "  ONLINE · LIVE SYNC  " } else { "  ONLINE · PAUSED  " }
    $lblStatusBadge.BackColor = if ($shared.AutoPrint) { [System.Drawing.Color]::FromArgb(22, 163, 74) } else { [System.Drawing.Color]::FromArgb(217, 119, 6) }
  } else {
    $lblStatusBadge.Text = "  OFFLINE · LOCAL MODE  "
    $lblStatusBadge.BackColor = [System.Drawing.Color]::FromArgb(217, 119, 6)
  }
  $outboxStr = if ([int]$shared.OutboxCount -gt 0) { " | Queued Sync: $($shared.OutboxCount)" } else { "" }
  $lblSub.Text = "PC: $pcName  |  Portal: $($shared.LocalUrl)/admin  |  Ready Printers: $($shared.ReadyPrinterCount)/$($shared.PrinterCount)  |  Printed: $($shared.JobsPrinted)$outboxStr"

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
})
$uiTimer.Start()

[void]$form.ShowDialog()
$shared.Running = $false
$uiTimer.Stop()
$tray.Dispose()
try { $psWorker.Stop(); $psWorker.Dispose(); $rs.Close(); $rs.Dispose() } catch { }
try { $psHttp.Stop(); $psHttp.Dispose(); $rsHttp.Close(); $rsHttp.Dispose() } catch { }
'@

$AppScriptPath = Join-Path $InstallDir "PrintFlow-Admin-PC-App.ps1"
$AppScript | Set-Content -Path $AppScriptPath -Encoding UTF8

# Compile native PrintFlowAdmin.exe using built-in Windows .NET csc.exe (zero console flash)
$ExeOutPath = Join-Path $InstallDir "PrintFlowAdmin.exe"
$CscExe = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$ExeBuilt = $false
if ($CscExe) {
  try {
    $CsSource = @"
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

static class Program {
  [STAThread]
  static void Main() {
    bool createdNew;
    using (var mutex = new Mutex(true, "Global\\PrintFlowAdminPC_$ShopId", out createdNew)) {
      string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PrintFlowAdminPC");
      string ps1 = Path.Combine(dir, "PrintFlow-Admin-PC-App.ps1");
      if (!File.Exists(ps1)) return;
      var psi = new ProcessStartInfo {
        FileName = "powershell.exe",
        Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\"",
        WorkingDirectory = dir,
        UseShellExecute = false,
        CreateNoWindow = true,
        WindowStyle = ProcessWindowStyle.Hidden
      };
      Process.Start(psi);
    }
  }
}
"@
    $CsPath = Join-Path $InstallDir "PrintFlowAdmin.cs"
    $CsSource | Set-Content -Path $CsPath -Encoding UTF8
    $null = & $CscExe /nologo /target:winexe /out:"$ExeOutPath" "$CsPath" 2>&1
    if (Test-Path $ExeOutPath) {
      $ExeBuilt = $true
      Write-Host "Built native Windows executable: $ExeOutPath" -ForegroundColor Green
    }
  } catch {
    Write-Host "Note: Native .exe compile skipped ($($_.Exception.Message)); using PowerShell launcher." -ForegroundColor DarkYellow
  }
}

$LauncherCmdPath = Join-Path $InstallDir "Launch-PrintFlow-Admin-PC.cmd"
"@echo off`r`nstart `"`" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"`r`n" | Set-Content -Path $LauncherCmdPath -Encoding ASCII

$DesktopPath = [Environment]::GetFolderPath("Desktop")
$WshShell = New-Object -ComObject WScript.Shell

$PcAppShortcutPath = Join-Path $DesktopPath "PrintFlow Admin PC Software ($ShopName).lnk"
$Sc1 = $WshShell.CreateShortcut($PcAppShortcutPath)
if ($ExeBuilt) {
  $Sc1.TargetPath = $ExeOutPath
  $Sc1.Arguments = ""
} else {
  $Sc1.TargetPath = "powershell.exe"
  $Sc1.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`""
}
$Sc1.WorkingDirectory = $InstallDir
$Sc1.IconLocation = "$env:SystemRoot\System32\shell32.dll,16"
$Sc1.Save()

$LocalAdminUrl = "http://127.0.0.1:4310/admin?windows_app=1&shop=$([uri]::EscapeDataString($ShopId))"
$AppBrowser = @(
  "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe",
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
  $StartupCmd = if ($ExeBuilt) { "`"$ExeOutPath`"" } else { "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"" }
  Set-ItemProperty -Path $RegPath -Name "PrintFlowAdminPC_$ShopId" -Value $StartupCmd
  Write-Host "Registered PrintFlow Admin PC Software to start automatically with Windows." -ForegroundColor Green
} catch {
  Write-Host "Note: Could not register auto-startup key ($($_.Exception.Message))." -ForegroundColor DarkYellow
}

Write-Host "`nInstalled PrintFlow Full Admin PC Software cleanly!" -ForegroundColor Green
Write-Host "Install Folder      : $InstallDir"
if ($ExeBuilt) { Write-Host "Executable App      : $ExeOutPath" }
Write-Host "Offline+Online UI   : $LocalAdminUrl"
Write-Host "Desktop PC Software : $PcAppShortcutPath"
Write-Host "Desktop Admin Portal: $WebShortcutPath"
Write-Host "`nLaunching PrintFlow Admin PC Software window now..." -ForegroundColor Cyan

if ($ExeBuilt) {
  Start-Process -FilePath $ExeOutPath -WorkingDirectory $InstallDir
} else {
  Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"" -WorkingDirectory $InstallDir
}
Start-Sleep -Seconds 2
