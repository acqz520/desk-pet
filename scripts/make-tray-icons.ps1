# 生成托盘爪印图标：assets/tray.png（显示）和 assets/tray-sleep.png（隐藏），带 @1.25x/@1.5x/@2x/@3x，
# Electron 按屏幕缩放自动挑。Windows / Linux 用；macOS 菜单栏仍用文字 🐾 / 💤。
# 用法：powershell -ExecutionPolicy Bypass -File scripts/make-tray-icons.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot '..\assets'
New-Item -ItemType Directory -Force $out | Out-Null

function New-Paw($file, $px, $fill, $edge) {
  $bmp = New-Object System.Drawing.Bitmap $px, $px
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $k = $px / 16.0 # 下面的坐标都按 16×16 写
  $g.ScaleTransform($k, $k)
  $brush = New-Object System.Drawing.SolidBrush $fill
  $pen = New-Object System.Drawing.Pen $edge, 0.9
  # 四个脚趾 + 一个掌垫（x, y, w, h）
  $pads = @(
    @(0.9, 5.6, 3.2, 3.9), @(4.2, 2.0, 3.3, 4.2), @(8.5, 2.0, 3.3, 4.2), @(11.9, 5.6, 3.2, 3.9)
  )
  foreach ($p in $pads) { $g.FillEllipse($brush, $p[0], $p[1], $p[2], $p[3]); $g.DrawEllipse($pen, $p[0], $p[1], $p[2], $p[3]) }
  # 掌垫：上窄下宽的圆角三瓣，用路径拼
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddBezier(8.0, 7.6, 10.6, 7.6, 13.4, 10.6, 13.0, 12.8)
  $path.AddBezier(13.0, 12.8, 12.7, 14.9, 10.2, 14.3, 8.0, 14.3)
  $path.AddBezier(8.0, 14.3, 5.8, 14.3, 3.3, 14.9, 3.0, 12.8)
  $path.AddBezier(3.0, 12.8, 2.6, 10.6, 5.4, 7.6, 8.0, 7.6)
  $path.CloseFigure()
  $g.FillPath($brush, $path); $g.DrawPath($pen, $path)
  $g.Dispose()
  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$scales = @(@('', 16), @('@1.25x', 20), @('@1.5x', 24), @('@2x', 32), @('@3x', 48))
$awake = [System.Drawing.Color]::FromArgb(255, 245, 160, 110) # 暖橘
$awakeEdge = [System.Drawing.Color]::FromArgb(255, 150, 70, 35)
$sleep = [System.Drawing.Color]::FromArgb(150, 170, 175, 182) # 半透明灰
$sleepEdge = [System.Drawing.Color]::FromArgb(170, 90, 95, 102)
foreach ($s in $scales) {
  New-Paw "tray$($s[0]).png" $s[1] $awake $awakeEdge
  New-Paw "tray-sleep$($s[0]).png" $s[1] $sleep $sleepEdge
}
Get-ChildItem $out | ForEach-Object { $_.Name }
