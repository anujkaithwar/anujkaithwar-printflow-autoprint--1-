<#
.SYNOPSIS
  PrintFlow AutoPrint — Admin PC Software Installer & Live Desktop Spooler (Windows 10/11)
.DESCRIPTION
  Zero-dependency Windows Desktop Application (Windows Forms + System Tray + Silent Auto-Print Engine).
  Installs into %LOCALAPPDATA%\PrintFlowAdminPC, syncs USB/Wi-Fi/LAN printers, creates Desktop
  shortcuts, enables optional Windows Startup, and launches the live Admin PC Software window.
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

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  PrintFlow Admin PC Software — Windows 10/11 Installer" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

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
  autoPrintEnabled = $true
  soundAlerts = $true
}
$ConfigPath = Join-Path $InstallDir "config.json"
$ConfigObj | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8

$AppScript = @'
$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$InstallDir = Join-Path $env:LOCALAPPDATA "PrintFlowAdminPC"
$ConfigPath = Join-Path $InstallDir "config.json"
$TempDir = Join-Path $env:TEMP "PrintFlowJobs"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

$cfg = Get-Content -Path $ConfigPath -Raw | ConvertFrom-Json
$pcName = $env:COMPUTERNAME

# Shared thread-safe state between Background Worker Runspace & WinForms UI
$shared = [hashtable]::Synchronized(@{
  Running = $true
  AutoPrint = if ($null -ne $cfg.autoPrintEnabled) { [bool]$cfg.autoPrintEnabled } else { $true }
  SoundAlerts = if ($null -ne $cfg.soundAlerts) { [bool]$cfg.soundAlerts } else { $true }
  Connected = $false
  ServerUrl = [string]$cfg.serverUrl
  ShopId = [string]$cfg.shopId
  AgentKey = [string]$cfg.agentKey
  LastSync = "Connecting..."
  PrinterCount = 0
  JobsPrinted = 0
  LastError = ""
  SyncNow = $true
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

# Background Worker ScriptBlock (never freezes WinForms UI)
$workerCode = {
  param($cfg, $pcName, $TempDir, $shared)
  Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.Printing -ErrorAction SilentlyContinue
  Add-Type -AssemblyName ReachFramework -ErrorAction SilentlyContinue
  $headers = @{ "X-Agent-Key" = $cfg.agentKey; "X-PC-Name" = $pcName }

  function Push-Log([string]$lvl, [string]$txt) {
    $shared.Logs.Enqueue([PSCustomObject]@{ Time = (Get-Date -Format "HH:mm:ss"); Level = $lvl; Message = $txt })
  }
  function Push-JobEvent([string]$code, [string]$file, [string]$printer, [string]$status, [string]$detail) {
    $shared.JobEvents.Enqueue([PSCustomObject]@{
      Time = (Get-Date -Format "HH:mm:ss")
      Code = $code
      File = $file
      Printer = $printer
      Status = $status
      Detail = $detail
    })
  }

  function Get-PrinterList {
    $portMap = @{}
    try {
      foreach ($pt in @(Get-PrinterPort -ErrorAction SilentlyContinue)) {
        if ($pt.Name) { $portMap[$pt.Name] = $pt }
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

  function Build-IppPayload([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes, [bool]$includeExtended) {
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

  function Send-Ipp([string]$httpUrl, [string]$jobName, [string]$docFmt, [int]$copies, [bool]$duplex, [string]$printerProfile, [byte[]]$fileBytes) {
    try {
      $payload = Build-IppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $true
      $resp = Invoke-WebRequest -Uri $httpUrl -Method Post -ContentType "application/ipp" -Body $payload -TimeoutSec 15 -UseBasicParsing
      if ($resp.StatusCode -lt 200 -or $resp.StatusCode -ge 300) { throw "IPP HTTP $($resp.StatusCode)" }
    } catch {
      $payload2 = Build-IppPayload $httpUrl $jobName $docFmt $copies $duplex $printerProfile $fileBytes $false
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

  function Print-JobFile($job, [string]$localFile, [string]$targetPrinter, [bool]$isSliced = $false) {
    $ext = if ($job.fileExtension) { [string]$job.fileExtension.ToLower() } else { [IO.Path]::GetExtension($localFile).ToLower() }
    $copies = [Math]::Max(1, [int]$job.options.copies)
    $duplex = ($job.options.sides -eq "double")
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
        Send-Ipp $httpUrl "$($job.code) $($job.originalFilename)" $fmt $copies $duplex $printerProfile $bytes
        return "Printed via Shop PC -> IPP ($httpUrl) $profileTag"
      }
    }

    $resolved = $targetPrinter
    if ([string]::IsNullOrWhiteSpace($resolved) -or -not (Get-Printer -Name $resolved -ErrorAction SilentlyContinue)) {
      $def = Get-Printer | Where-Object { $_.Default -eq $true -or $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
      if ($def) { $resolved = [string]$def.Name }
    }

    $appliedProf = Apply-PrinterPropertiesForJob $resolved $printerProfile
    if ($appliedProf) {
      Push-Log "INFO" "Printer property switched on $resolved -> $appliedProf"
    }

    if ($ext -in @(".jpg", ".jpeg", ".png", ".bmp", ".gif")) {
      Send-ImagePrint $localFile $resolved $copies ($job.options.orientation -eq "landscape") $printerProfile $paperSize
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
              Send-Ipp "http://$lanIp`:631/ipp/print" "$($job.code)" "application/pdf" $copies $duplex $printerProfile $bytes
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

  $tick = 0
  $seenPayIds = New-Object 'System.Collections.Generic.HashSet[string]'
  $isFirstPayPoll = $true
  Push-Log "INFO" "Admin PC Software started on [$pcName] for [$($cfg.shopName)]"

  while ($shared.Running) {
    $activeServer = ([string]$shared.ServerUrl).Trim().TrimEnd('/')
    $activeShopId = [string]$shared.ShopId
    $activeKey = [string]$shared.AgentKey
    $headers = @{ "X-Agent-Key" = $activeKey; "X-PC-Name" = $pcName }
    try {
      if ($shared.SyncNow -or ($tick % 20 -eq 0)) {
        $shared.SyncNow = $false
        $printers = Get-PrinterList
        $shared.PrinterCount = $printers.Count
        $payload = @{ pcName = $pcName; printers = $printers } | ConvertTo-Json -Depth 4
        Invoke-RestMethod -Uri "$activeServer/api/agent/printers" -Headers $headers -Method Post -ContentType "application/json" -Body $payload -TimeoutSec 10 | Out-Null
        Push-Log "OK" "Synced $($printers.Count) Windows printer(s) to $activeServer"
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
            if (-not $pidStr) { continue }
            if ($seenPayIds.Contains($pidStr)) { continue }
            $null = $seenPayIds.Add($pidStr)

            if ($isFirstPayPoll -and $pj.paidAt) {
              $parsedPaidAt = [DateTimeOffset]::MinValue
              if ([DateTimeOffset]::TryParse([string]$pj.paidAt, [ref]$parsedPaidAt)) {
                if (([DateTimeOffset]::UtcNow - $parsedPaidAt.ToUniversalTime()).TotalSeconds -gt 90) {
                  continue
                }
              } else {
                continue
              }
            }

            $amtStr = "{0:0.00}" -f ([double]$pj.totalAmount)
            $custName = if ($pj.customerName) { [string]$pj.customerName } else { "Customer" }
            $methodRaw = if ($pj.paymentMethod) { [string]$pj.paymentMethod } else { "upi" }
            $methodLabel = switch ($methodRaw) {
              "upi_qr" { "UPI QR" }
              "cashfree" { "Cashfree" }
              "razorpay" { "Razorpay" }
              "phonepe" { "PhonePe" }
              "paytm" { "Paytm" }
              "counter_cash" { "Counter Cash" }
              "loyalty_free" { "Free Credit" }
              default { $methodRaw.ToUpper() }
            }
            $shared.PayEvents.Enqueue([PSCustomObject]@{
              Time = (Get-Date -Format "HH:mm:ss")
              Code = [string]$pj.code
              Customer = $custName
              Amount = $amtStr
              Method = $methodLabel
              File = [string]$pj.originalFilename
            })
            Push-Log "PAY" "Payment Received: Rs.$amtStr ($($pj.code)) - $custName [$methodLabel]"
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
            try {
              if ($dlResp -and $dlResp.Headers) {
                $sv = $dlResp.Headers["X-PrintFlow-Sliced"]
                if ($sv -and ([string]($sv -join "")).Trim() -eq "1") { $isSliced = $true }
              }
            } catch { }

            $outcome = Print-JobFile $job $localFile $targetPrinter $isSliced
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
    } catch {
      $shared.Connected = $false
      $shared.LastError = [string]$_.Exception.Message
      Push-Log "WARN" "Connection issue ($activeServer): $($shared.LastError)"
    }
    $tick++
    Start-Sleep -Seconds ([Math]::Max(2, [int]$cfg.pollSeconds))
  }
}

$rs = [runspacefactory]::CreateRunspace()
$rs.ApartmentState = "STA"
$rs.ThreadOptions = "ReuseThread"
$rs.Open()
$psWorker = [powershell]::Create()
$psWorker.Runspace = $rs
$null = $psWorker.AddScript($workerCode).AddArgument($cfg).AddArgument($pcName).AddArgument($TempDir).AddArgument($shared)
$asyncHandle = $psWorker.BeginInvoke()

# Build Windows Forms GUI Window
$form = New-Object System.Windows.Forms.Form
$form.Text = "PrintFlow Admin PC Software - $($cfg.shopName) [$pcName]"
$form.Size = New-Object System.Drawing.Size(920, 610)
$form.MinimumSize = New-Object System.Drawing.Size(780, 500)
$form.StartPosition = "CenterScreen"
$form.BackColor = [System.Drawing.Color]::FromArgb(248, 250, 252)
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)

# Top Header Panel
$headerPanel = New-Object System.Windows.Forms.Panel
$headerPanel.Dock = "Top"
$headerPanel.Height = 76
$headerPanel.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$headerPanel.Padding = New-Object System.Windows.Forms.Padding(16, 12, 16, 12)
$form.Controls.Add($headerPanel)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = "PrintFlow Admin PC Software — $($cfg.shopName)"
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 13)
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(16, 12)
$headerPanel.Controls.Add($lblTitle)

$lblSub = New-Object System.Windows.Forms.Label
$lblSub.Text = "PC: $pcName  |  Server: $($cfg.serverUrl)  |  Printers: 0  |  Printed: 0"
$lblSub.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
$lblSub.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$lblSub.AutoSize = $true
$lblSub.Location = New-Object System.Drawing.Point(16, 42)
$headerPanel.Controls.Add($lblSub)

$lblStatusBadge = New-Object System.Windows.Forms.Label
$lblStatusBadge.Text = "  CONNECTING...  "
$lblStatusBadge.BackColor = [System.Drawing.Color]::FromArgb(217, 119, 6)
$lblStatusBadge.ForeColor = [System.Drawing.Color]::White
$lblStatusBadge.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
$lblStatusBadge.AutoSize = $true
$lblStatusBadge.Padding = New-Object System.Windows.Forms.Padding(8, 5, 8, 5)
$lblStatusBadge.Anchor = "Top,Right"
$lblStatusBadge.Location = New-Object System.Drawing.Point(670, 22)
$headerPanel.Controls.Add($lblStatusBadge)

# Action Toolbar Panel
$toolPanel = New-Object System.Windows.Forms.FlowLayoutPanel
$toolPanel.Dock = "Top"
$toolPanel.AutoSize = $true
$toolPanel.AutoSizeMode = "GrowAndShrink"
$toolPanel.WrapContents = $true
$toolPanel.BackColor = [System.Drawing.Color]::White
$toolPanel.Padding = New-Object System.Windows.Forms.Padding(12, 8, 12, 8)
$form.Controls.Add($toolPanel)

$btnToggleAuto = New-Object System.Windows.Forms.Button
$btnToggleAuto.Text = if ($shared.AutoPrint) { "Auto-Print: ON" } else { "Auto-Print: PAUSED" }
$btnToggleAuto.Size = New-Object System.Drawing.Size(145, 32)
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

$btnPaySound = New-Object System.Windows.Forms.Button
$btnPaySound.Text = if ($shared.SoundAlerts) { "Pay Sound: ON" } else { "Pay Sound: MUTED" }
$btnPaySound.Size = New-Object System.Drawing.Size(130, 32)
$btnPaySound.FlatStyle = "Flat"
$btnPaySound.BackColor = if ($shared.SoundAlerts) { [System.Drawing.Color]::FromArgb(209, 250, 229) } else { [System.Drawing.Color]::FromArgb(241, 245, 249) }
$btnPaySound.ForeColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
$btnPaySound.Add_Click({
  $shared.SoundAlerts = -not $shared.SoundAlerts
  $btnPaySound.Text = if ($shared.SoundAlerts) { "Pay Sound: ON" } else { "Pay Sound: MUTED" }
  $btnPaySound.BackColor = if ($shared.SoundAlerts) { [System.Drawing.Color]::FromArgb(209, 250, 229) } else { [System.Drawing.Color]::FromArgb(241, 245, 249) }
  $cfg.soundAlerts = $shared.SoundAlerts
  try { $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8 } catch { }
  Enqueue-Log "INFO" ("Payment Sound Alerts " + $(if ($shared.SoundAlerts) { "ENABLED" } else { "MUTED" }))
})
$toolPanel.Controls.Add($btnPaySound)

$btnSyncPrinters = New-Object System.Windows.Forms.Button
$btnSyncPrinters.Text = "Sync Local Printers"
$btnSyncPrinters.Size = New-Object System.Drawing.Size(145, 32)
$btnSyncPrinters.FlatStyle = "Flat"
$btnSyncPrinters.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$btnSyncPrinters.Add_Click({ $shared.SyncNow = $true })
$toolPanel.Controls.Add($btnSyncPrinters)

$btnOpenWebAdmin = New-Object System.Windows.Forms.Button
$btnOpenWebAdmin.Text = "Open Web Admin"
$btnOpenWebAdmin.Size = New-Object System.Drawing.Size(135, 32)
$btnOpenWebAdmin.FlatStyle = "Flat"
$btnOpenWebAdmin.BackColor = [System.Drawing.Color]::FromArgb(219, 234, 254)
$btnOpenWebAdmin.ForeColor = [System.Drawing.Color]::FromArgb(30, 64, 175)
$btnOpenWebAdmin.Add_Click({
  $base = ([string]$shared.ServerUrl).Trim().TrimEnd('/')
  $adminUrl = "$base/admin?shop=$([uri]::EscapeDataString([string]$shared.ShopId))"
  $browser = @("$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if ($browser) { Start-Process -FilePath $browser -ArgumentList "--app=`"$adminUrl`"" } else { Start-Process $adminUrl }
})
$toolPanel.Controls.Add($btnOpenWebAdmin)

$btnServerCfg = New-Object System.Windows.Forms.Button
$btnServerCfg.Text = "Website URL"
$btnServerCfg.Size = New-Object System.Drawing.Size(106, 32)
$btnServerCfg.FlatStyle = "Flat"
$btnServerCfg.BackColor = [System.Drawing.Color]::FromArgb(254, 249, 195)
$btnServerCfg.ForeColor = [System.Drawing.Color]::FromArgb(133, 77, 14)
$btnServerCfg.Add_Click({
  $dlg = New-Object System.Windows.Forms.Form
  $dlg.Text = "PrintFlow Website / Server Settings"
  $dlg.Size = New-Object System.Drawing.Size(480, 265)
  $dlg.StartPosition = "CenterParent"
  $dlg.FormBorderStyle = "FixedDialog"
  $dlg.MaximizeBox = $false
  $dlg.MinimizeBox = $false

  $l1 = New-Object System.Windows.Forms.Label; $l1.Text = "Website URL (e.g. https://autoprint.upgradenetwork.in):"; $l1.Location = New-Object System.Drawing.Point(16, 14); $l1.AutoSize = $true; $dlg.Controls.Add($l1)
  $tUrl = New-Object System.Windows.Forms.TextBox; $tUrl.Text = [string]$shared.ServerUrl; $tUrl.Location = New-Object System.Drawing.Point(16, 36); $tUrl.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tUrl)

  $l2 = New-Object System.Windows.Forms.Label; $l2.Text = "Shop ID:"; $l2.Location = New-Object System.Drawing.Point(16, 70); $l2.AutoSize = $true; $dlg.Controls.Add($l2)
  $tShop = New-Object System.Windows.Forms.TextBox; $tShop.Text = [string]$shared.ShopId; $tShop.Location = New-Object System.Drawing.Point(16, 92); $tShop.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tShop)

  $l3 = New-Object System.Windows.Forms.Label; $l3.Text = "Agent Key:"; $l3.Location = New-Object System.Drawing.Point(16, 126); $l3.AutoSize = $true; $dlg.Controls.Add($l3)
  $tKey = New-Object System.Windows.Forms.TextBox; $tKey.Text = [string]$shared.AgentKey; $tKey.Location = New-Object System.Drawing.Point(16, 148); $tKey.Size = New-Object System.Drawing.Size(430, 24); $dlg.Controls.Add($tKey)

  $btnSave = New-Object System.Windows.Forms.Button; $btnSave.Text = "Save & Reconnect"; $btnSave.Location = New-Object System.Drawing.Point(296, 186); $btnSave.Size = New-Object System.Drawing.Size(150, 30)
  $btnSave.DialogResult = [System.Windows.Forms.DialogResult]::OK; $dlg.Controls.Add($btnSave)
  $dlg.AcceptButton = $btnSave

  if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) {
    $newUrl = ($tUrl.Text).Trim()
    if ($newUrl -and $newUrl -notmatch '^https?://') { $newUrl = "https://$newUrl" }
    $newUrl = ($newUrl.TrimEnd('/')) -replace '/admin/?$', ''
    $newShop = ($tShop.Text).Trim()
    $newKey = ($tKey.Text).Trim()
    if ($newUrl) {
      $shared.ServerUrl = $newUrl
      if ($newShop) { $shared.ShopId = $newShop }
      if ($newKey) { $shared.AgentKey = $newKey }
      $cfg.serverUrl = $shared.ServerUrl
      $cfg.shopId = $shared.ShopId
      $cfg.agentKey = $shared.AgentKey
      $cfg | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8
      $shared.SyncNow = $true
      Enqueue-Log "INFO" "Updated Server URL -> $($shared.ServerUrl)"
    }
  }
})
$toolPanel.Controls.Add($btnServerCfg)

$btnHideTray = New-Object System.Windows.Forms.Button
$btnHideTray.Text = "Minimize to Tray"
$btnHideTray.Size = New-Object System.Drawing.Size(120, 32)
$btnHideTray.FlatStyle = "Flat"
$btnHideTray.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$btnHideTray.Add_Click({ $form.Hide() })
$toolPanel.Controls.Add($btnHideTray)

# Live Shop Payment Notification Strip
$payBannerPanel = New-Object System.Windows.Forms.Panel
$payBannerPanel.Dock = "Top"
$payBannerPanel.Height = 36
$payBannerPanel.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249)
$payBannerPanel.Padding = New-Object System.Windows.Forms.Padding(16, 8, 16, 6)
$form.Controls.Add($payBannerPanel)

$lblLastPay = New-Object System.Windows.Forms.Label
$lblLastPay.Text = "Shop Payment Alerts Active — Ready for new customer UPI / Gateway payments"
$lblLastPay.ForeColor = [System.Drawing.Color]::FromArgb(51, 65, 85)
$lblLastPay.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 9.5)
$lblLastPay.Dock = "Fill"
$lblLastPay.TextAlign = "MiddleLeft"
$payBannerPanel.Controls.Add($lblLastPay)

# SplitContainer: Top Live Jobs ListView, Bottom Activity Console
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
$null = $lvJobs.Columns.Add("Details", 210)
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

# System Tray Icon
$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Application
$tray.Text = "PrintFlow Admin PC Software ($($cfg.shopName))"
$tray.Visible = $true

$trayMenu = New-Object System.Windows.Forms.ContextMenuStrip
$miOpen = $trayMenu.Items.Add("Show PrintFlow PC Software")
$miOpen.Add_Click({ $form.Show(); $form.WindowState = "Normal"; $form.Activate() })
$miExit = $trayMenu.Items.Add("Stop Agent & Exit")
$miExit.Add_Click({
  $shared.Running = $false
  $tray.Visible = $false
  $form.Tag = "ForceClose"
  $form.Close()
})
$tray.ContextMenuStrip = $trayMenu
$tray.Add_DoubleClick({ $form.Show(); $form.WindowState = "Normal"; $form.Activate() })

$form.Add_FormClosing({
  param($s, $e)
  if ($form.Tag -ne "ForceClose" -and $e.CloseReason -eq [System.Windows.Forms.CloseReason]::UserClosing) {
    $e.Cancel = $true
    $form.Hide()
    $tray.ShowBalloonTip(2000, "PrintFlow Admin PC Software", "Running silently in system tray.", [System.Windows.Forms.ToolTipIcon]::Info)
  } else {
    $shared.Running = $false
    $tray.Visible = $false
  }
})

# UI Refresh Timer (400ms)
$uiTimer = New-Object System.Windows.Forms.Timer
$uiTimer.Interval = 400
$uiTimer.Add_Tick({
  if ($shared.Connected) {
    $lblStatusBadge.Text = if ($shared.AutoPrint) { "  ONLINE · LIVE  " } else { "  ONLINE · PAUSED  " }
    $lblStatusBadge.BackColor = if ($shared.AutoPrint) { [System.Drawing.Color]::FromArgb(22, 163, 74) } else { [System.Drawing.Color]::FromArgb(217, 119, 6) }
  } else {
    $lblStatusBadge.Text = "  OFFLINE / RETRYING  "
    $lblStatusBadge.BackColor = [System.Drawing.Color]::FromArgb(220, 38, 38)
  }
  $lblSub.Text = "PC: $pcName  |  $($shared.ServerUrl)  |  Sync: $($shared.LastSync)  |  Printers: $($shared.PrinterCount)  |  Printed: $($shared.JobsPrinted)"

  $logEntry = $null
  while ($shared.Logs.TryDequeue([ref]$logEntry)) {
    $line = "[$($logEntry.Time)] [$($logEntry.Level)] $($logEntry.Message)`r`n"
    $txtLog.AppendText($line)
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
    $tray.ShowBalloonTip(7000, "Payment Received: Rs.$($payEv.Amount)", "Job $($payEv.Code) - $($payEv.Customer) ($($payEv.Method))`n$($payEv.File)", [System.Windows.Forms.ToolTipIcon]::Info)
    if ($shared.SoundAlerts) {
      try { [System.Media.SystemSounds]::Asterisk.Play() } catch { }
    }
  }
})
$uiTimer.Start()

[void]$form.ShowDialog()
$shared.Running = $false
$uiTimer.Stop()
$tray.Dispose()
try { $psWorker.Stop(); $psWorker.Dispose(); $rs.Close(); $rs.Dispose() } catch { }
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

# Launcher .cmd (fallback)
$LauncherCmdPath = Join-Path $InstallDir "Launch-PrintFlow-Admin-PC.cmd"
"@echo off`r`nstart `"`" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"`r`n" | Set-Content -Path $LauncherCmdPath -Encoding ASCII

# Desktop Shortcuts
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

$AdminUrl = "$($ServerUrl.TrimEnd('/'))/admin?windows_app=1&shop=$([uri]::EscapeDataString($ShopId))"
$AppBrowser = @(
  "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$WebShortcutPath = Join-Path $DesktopPath "PrintFlow Web Admin ($ShopName).lnk"
$Sc2 = $WshShell.CreateShortcut($WebShortcutPath)
if ($AppBrowser) {
  $Sc2.TargetPath = $AppBrowser
  $Sc2.Arguments = "--app=`"$AdminUrl`""
} else {
  $Sc2.TargetPath = $AdminUrl
}
$Sc2.Save()

# Auto-register in Windows Startup for seamless counter operations
try {
  $RegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
  $StartupCmd = if ($ExeBuilt) { "`"$ExeOutPath`"" } else { "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"" }
  Set-ItemProperty -Path $RegPath -Name "PrintFlowAdminPC_$ShopId" -Value $StartupCmd
  Write-Host "Registered PrintFlow Admin PC Software to start automatically with Windows." -ForegroundColor Green
} catch {
  Write-Host "Note: Could not register auto-startup key ($($_.Exception.Message))." -ForegroundColor DarkYellow
}

Write-Host "`nInstalled PrintFlow Admin PC Software cleanly!" -ForegroundColor Green
Write-Host "Install Folder      : $InstallDir"
if ($ExeBuilt) { Write-Host "Executable App      : $ExeOutPath" }
Write-Host "Desktop PC Software : $PcAppShortcutPath"
Write-Host "Desktop Web Admin   : $WebShortcutPath"
Write-Host "`nLaunching PrintFlow Admin PC Software window now..." -ForegroundColor Cyan

if ($ExeBuilt) {
  Start-Process -FilePath $ExeOutPath -WorkingDirectory $InstallDir
} else {
  Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$AppScriptPath`"" -WorkingDirectory $InstallDir
}
Start-Sleep -Seconds 2
