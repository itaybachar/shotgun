<#
  Renders Shotgun's icons and link-preview image from their sources:

    public/icon.svg  ->  public/icon-512.png, icon-192.png, apple-touch-icon.png, favicon.ico
    design/og.html   ->  public/og.png  (1200x630)

  Uses the Microsoft Edge that ships with Windows, headless, so there is
  nothing to install. Run it after changing either source:

    npm run brand

  Set EDGE_PATH to use another Chromium browser.
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$public = Join-Path $root 'public'
$design = Join-Path $root 'design'

$edge = $env:EDGE_PATH
if (-not $edge) { $edge = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe' }
if (-not (Test-Path $edge)) { throw "Edge not found at $edge - set EDGE_PATH." }

# A throwaway profile, so a running Edge window is never touched.
$work = Join-Path ([System.IO.Path]::GetTempPath()) 'shotgun-render'
New-Item -ItemType Directory -Force $work | Out-Null

function Get-FileUrl([string]$path) { 'file:///' + ($path -replace '\\', '/') }

# Screenshot a page at an exact viewport size, at one device pixel per CSS pixel.
function Save-Screenshot([string]$url, [int]$width, [int]$height, [string]$out) {
  if (Test-Path $out) { Remove-Item $out }
  $edgeArgs = @(
    '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1',
    "--user-data-dir=`"$work\profile`"",
    "--window-size=$width,$height",
    # time for the web fonts to arrive before the shot is taken
    '--virtual-time-budget=10000',
    "--screenshot=`"$out`"",
    $url
  )
  Start-Process -FilePath $edge -ArgumentList $edgeArgs -Wait -NoNewWindow -RedirectStandardError "$work\edge.log"
  if (-not (Test-Path $out)) { throw "Edge produced no screenshot for $url" }
}

# Keep the top-left size x size pixels of a screenshot.
function Save-Crop([string]$src, [int]$size, [string]$out) {
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList $src
  try {
    $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $size, $size
    $crop = $bmp.Clone($rect, $bmp.PixelFormat)
    try { $crop.Save($out, [System.Drawing.Imaging.ImageFormat]::Png) } finally { $crop.Dispose() }
  } finally { $bmp.Dispose() }
}

# An .ico holding PNG images, which every browser and Windows since Vista reads.
function Save-Ico([string[]]$pngs, [int[]]$dims, [string]$out) {
  $images = @($pngs | ForEach-Object { , [System.IO.File]::ReadAllBytes($_) })
  $stream = New-Object System.IO.MemoryStream
  $w = New-Object System.IO.BinaryWriter -ArgumentList $stream
  $w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$images.Count)
  $offset = 6 + 16 * $images.Count
  for ($i = 0; $i -lt $images.Count; $i++) {
    $d = $dims[$i] % 256  # 0 means 256
    $w.Write([Byte]$d); $w.Write([Byte]$d)
    $w.Write([Byte]0); $w.Write([Byte]0)
    $w.Write([UInt16]1); $w.Write([UInt16]32)
    $w.Write([UInt32]$images[$i].Length); $w.Write([UInt32]$offset)
    $offset += $images[$i].Length
  }
  foreach ($img in $images) { $w.Write([byte[]]$img) }
  $w.Flush()
  [System.IO.File]::WriteAllBytes($out, $stream.ToArray())
  $w.Dispose()
}

# Each size is rasterised from the SVG at that size, not shrunk from a large
# bitmap, so the small ones stay sharp.
$iconPage = Get-FileUrl (Join-Path $design 'icon.html')
$sizes = @(
  @{ px = 512; name = 'icon-512.png' },
  @{ px = 192; name = 'icon-192.png' },
  @{ px = 180; name = 'apple-touch-icon.png' },
  @{ px = 32; name = 'favicon-32.png' },
  @{ px = 16; name = 'favicon-16.png' }
)
foreach ($s in $sizes) {
  $shot = Join-Path $work "shot-$($s.px).png"
  Save-Screenshot "$iconPage`?size=$($s.px)" 512 512 $shot
  Save-Crop $shot $s.px (Join-Path $work $s.name)
}
foreach ($name in 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png') {
  Copy-Item (Join-Path $work $name) (Join-Path $public $name) -Force
}
Save-Ico @((Join-Path $work 'favicon-16.png'), (Join-Path $work 'favicon-32.png')) @(16, 32) (Join-Path $public 'favicon.ico')

Save-Screenshot (Get-FileUrl (Join-Path $design 'og.html')) 1200 630 (Join-Path $public 'og.png')

foreach ($name in 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png', 'favicon.ico', 'og.png') {
  $f = Get-Item (Join-Path $public $name)
  '{0,-22} {1,7:N0} bytes' -f $f.Name, $f.Length
}
