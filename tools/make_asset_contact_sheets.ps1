Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$root = 'C:\Users\EDY\Desktop\wxgame-base\assets\resources\textures'
$out = 'C:\Users\EDY\Desktop\wxgame-base\docs\art\contact_sheets'
New-Item -ItemType Directory -Force -Path $out | Out-Null

$files = Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object { $_.Extension -match '^\.(png|jpg|jpeg)$' }
$groups = @{}
foreach ($f in $files) {
    $rel = $f.FullName.Substring($root.Length + 1)
    $parts = $rel.Split([char[]]@('\', '/'))
    if (($parts[0] -eq 'animations' -or $parts[0] -eq 'ui') -and $parts.Count -ge 3) {
        $key = ($parts[0..1] -join '/')
    } else {
        $key = $parts[0]
    }
    if (-not $groups.ContainsKey($key)) { $groups[$key] = New-Object System.Collections.Generic.List[object] }
    $groups[$key].Add($f)
}

$thumb = 170
$labelH = 38
$cols = 5
$cellW = $thumb + 16
$cellH = $thumb + $labelH + 16
$font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8)
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(230, 238, 255))
$bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(24, 30, 44))
$cellBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(42, 50, 68))
$labelBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(12, 16, 26))

foreach ($key in ($groups.Keys | Sort-Object)) {
    $list = @($groups[$key] | Sort-Object FullName)
    $sheetIndex = 1
    for ($start = 0; $start -lt $list.Count; $start += 25) {
        $batch = @($list[$start..([Math]::Min($start + 24, $list.Count - 1))])
        $rows = [Math]::Ceiling($batch.Count / $cols)
        $bmp = New-Object System.Drawing.Bitmap ($cols * $cellW), ($rows * $cellH)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.Clear([System.Drawing.Color]::FromArgb(24,30,44))
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        for ($i = 0; $i -lt $batch.Count; $i++) {
            $r = [Math]::Floor($i / $cols)
            $c = $i % $cols
            $x = $c * $cellW + 8
            $y = $r * $cellH + 8
            $g.FillRectangle($cellBrush, $x, $y, $thumb, $thumb)
            $img = $null
            try {
                $img = [System.Drawing.Image]::FromFile($batch[$i].FullName)
                $scale = [Math]::Min(($thumb - 8) / $img.Width, ($thumb - 8) / $img.Height)
                $w = [int][Math]::Max(1, $img.Width * $scale)
                $h = [int][Math]::Max(1, $img.Height * $scale)
                $ix = $x + [int](($thumb - $w) / 2)
                $iy = $y + [int](($thumb - $h) / 2)
                $g.DrawImage($img, $ix, $iy, $w, $h)
                $g.FillRectangle($labelBrush, $x, $y + $thumb, $thumb, $labelH)
                $name = [System.IO.Path]::GetFileNameWithoutExtension($batch[$i].Name)
                if ($name.Length -gt 22) { $name = $name.Substring(0,21) + '...' }
                $g.DrawString($name, $font, $brush, $x + 3, $y + $thumb + 3)
                $g.DrawString("$($img.Width)x$($img.Height)", $font, $brush, $x + 3, $y + $thumb + 18)
            } catch {
                $g.DrawString("ERR", $font, [System.Drawing.Brushes]::Red, $x + 4, $y + 4)
            } finally {
                if ($img) { $img.Dispose() }
            }
        }
        $safeKey = $key.Replace('/', '_')
        $safe = $safeKey + ('_{0:D2}.jpg' -f $sheetIndex)
        $bmp.Save((Join-Path $out $safe), [System.Drawing.Imaging.ImageFormat]::Jpeg)
        $g.Dispose(); $bmp.Dispose()
        $sheetIndex++
    }
}

$font.Dispose(); $brush.Dispose(); $bgBrush.Dispose(); $cellBrush.Dispose(); $labelBrush.Dispose()
Write-Output "groups=$($groups.Count) files=$($files.Count) out=$out"
Get-ChildItem $out -File | Select-Object Name,Length
