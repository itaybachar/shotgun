<#
  Photographs the first-time introduction's panels from the app itself:

    /shots/where   ->  public/intro/where.png
    /shots/crew    ->  public/intro/crew.png
    /shots/plan    ->  public/intro/plan.png
    /shots/ways    ->  public/intro/ways.png
    /shots/ticket  ->  public/intro/ticket.png

  The pages are the app's own components against the demo trip (see
  src/components/ShotsPage.tsx), so this is a photograph of the real UI rather
  than a drawing of it. Change the interface, run this again, and the intro is
  showing the new interface:

    npm run shots

  It serves the app in demo mode, so every picture is planned on the mock
  provider: no Google request, no map tiles, no real address, nothing to
  attribute. The shot routes are dev-only, which is why this drives the dev
  server rather than a build — a production build drops them.

  Uses the Microsoft Edge that ships with Windows, headless, the same way
  `npm run brand` does. Set EDGE_PATH to use another Chromium browser.
#>
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'public/intro'

$edge = $env:EDGE_PATH
if (-not $edge) { $edge = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe' }
if (-not (Test-Path $edge)) { throw "Edge not found at $edge - set EDGE_PATH." }

# Its own port, so a dev server you already have running is left alone.
$port = 5199
$work = Join-Path ([System.IO.Path]::GetTempPath()) 'shotgun-intro'
New-Item -ItemType Directory -Force $work | Out-Null
New-Item -ItemType Directory -Force $out | Out-Null

# Every panel is captured at the same size, and that is the point: the intro
# swaps one picture for another in a fixed frame, so a panel with its own
# height would make the dialog jump as you step through it. 600 is the tallest
# panel's content (the ranked ways in); the shorter ones simply end early
# against the same dark ground the dialog is drawn on.
#
# The width is not free to choose. Headless Edge will not lay a page out
# narrower than about 484 CSS pixels on Windows, but it still crops the
# screenshot to exactly the window width it was given - ask for 400 and you get
# a 400-wide photograph of a 484-wide page, with the right-hand edge of
# everything sliced off. 500 is the first width that is honoured both times,
# and it is still well inside the app's 560px phone breakpoint, so what gets
# photographed is the phone layout.
$width = 500
$height = 600
$shots = @('where', 'crew', 'plan', 'ways', 'ticket')

# Two device pixels per CSS pixel, so the panels stay sharp on the phones most
# people meet this on.
$scale = 2

Write-Host "Starting the app in demo mode on port $port ..."
$vite = Join-Path $root 'node_modules/vite/bin/vite.js'
# node directly, not npm: one process, so stopping it actually stops it.
$server = Start-Process -FilePath 'node' `
  -ArgumentList @($vite, '--mode', 'demo', '--port', $port, '--strictPort') `
  -WorkingDirectory $root -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$work\vite.log" -RedirectStandardError "$work\vite.err"

try {
  $base = "http://localhost:$port"
  $up = $false
  foreach ($i in 1..60) {
    Start-Sleep -Milliseconds 500
    try {
      Invoke-WebRequest -Uri $base -UseBasicParsing -TimeoutSec 2 | Out-Null
      $up = $true
      break
    } catch {
      if ($server.HasExited) { throw "The dev server stopped. See $work\vite.err" }
    }
  }
  if (-not $up) { throw "The dev server never answered on $base. See $work\vite.err" }

  foreach ($s in $shots) {
    $file = Join-Path $out "$s.png"
    if (Test-Path $file) { Remove-Item $file }
    $edgeArgs = @(
      '--headless=new', '--disable-gpu', '--hide-scrollbars',
      "--force-device-scale-factor=$scale",
      "--user-data-dir=`"$work\profile`"",
      "--window-size=$width,$height",
      # Time for the web fonts, the module graph and the plan to settle before
      # the shutter. The pages do no real-timer work, so virtual time covers it.
      '--virtual-time-budget=15000',
      "--screenshot=`"$file`"",
      "$base/shots/$s"
    )
    Start-Process -FilePath $edge -ArgumentList $edgeArgs -Wait -NoNewWindow -RedirectStandardError "$work\edge.log"
    if (-not (Test-Path $file)) { throw "Edge produced no screenshot for $s" }
  }
} finally {
  if (-not $server.HasExited) {
    Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  }
}

foreach ($s in $shots) {
  $f = Get-Item (Join-Path $out "$s.png")
  '{0,-16} {1,8:N0} bytes' -f $f.Name, $f.Length
}
