# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
# folder-picker.ps1 -- answer the browser's folder picker (showDirectoryPicker: the Windows "Select Folder" dialog) by UI
# Automation: put -Path in its Folder box and press Select Folder; then answer the browser's permission prompt for editing
# files in it (the button named -Allow). Used by the unattended runs (tools/pico2-hil/run.mjs, Copy to the Pico's drive).
# No global keyboard or mouse input (the PC may be in use). Development only.
#   powershell -File folder-picker.ps1 -Path 'E:\' [-Allow 'Allow'] [-TimeoutSec 20]
# Only the test page's browser window is searched (its title holds "MAVILERA"): other browser windows on the PC are never read.
param([Parameter(Mandatory)][string]$Path, [string]$Allow = 'Allow', [int]$TimeoutSec = 20)
$mine = { param($w) $w.Current.ClassName -like 'Chrome_WidgetWin*' -and $w.Current.Name -match 'MAVILERA' }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.Condition]::TrueCondition
$ctl = { param($e) $e.Current.ControlType.ProgrammaticName }
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$log = @()

# 1. the Select Folder dialog: a #32770 window, top level or owned by the browser window
$dlg = $null
while (-not $dlg -and (Get-Date) -lt $deadline) {
  foreach ($w in $A::RootElement.FindAll($T::Children, $C)) {
    if ($w.Current.ClassName -eq '#32770' -and $w.Current.Name -match 'site') { $dlg = $w; break }
    if (& $mine $w) {
      $d = $w.FindAll($T::Children, $C) | Where-Object { $_.Current.ClassName -eq '#32770' } | Select-Object -First 1
      if ($d) { $dlg = $d; break }
    }
  }
  if (-not $dlg) { Start-Sleep -Milliseconds 300 }
}
if (-not $dlg) { "no folder dialog within $TimeoutSec s"; exit 1 }
$log += "dialog: '$($dlg.Current.Name)'"
# The Folder box (edit 1152) and the OK button (id 1, "Select Folder") are plain Win32 controls that UI Automation shows as
# panes without patterns (seen 2026-11-23, Chrome 158, Windows 11): set the box's text with WM_SETTEXT and post BM_CLICK to the
# button, by their window handles. Messages to those two windows only; no global keyboard or mouse input. The P/Invoke
# declarations are emitted in memory (Add-Type compiles to %TEMP%, which was refused on this PC).
$ab = [System.Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly((New-Object System.Reflection.AssemblyName 'HilWin32'), 'Run')
$tb = $ab.DefineDynamicModule('HilWin32').DefineType('HilWin32.U', 'Public, Class')
$pin = { param($name, $entry, $ret, $ptypes)
  $m = $tb.DefinePInvokeMethod($name, 'user32.dll', 'Public, Static, PinvokeImpl', 'Standard', $ret, $ptypes, 'Winapi', 'Unicode')
  $m.SetImplementationFlags('PreserveSig') }
& $pin 'SendMessageW' 'SendMessageW' ([IntPtr]) ([Type[]]@([IntPtr], [UInt32], [IntPtr], [string]))
& $pin 'PostMessageW' 'PostMessageW' ([bool]) ([Type[]]@([IntPtr], [UInt32], [IntPtr], [IntPtr]))
$U = $tb.CreateType()
$byId = { param($id) $dlg.FindFirst($T::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, $id))) }
$box = $null; $sel = $null; $until = (Get-Date).AddSeconds(10)
while (-not ($box -and $sel) -and (Get-Date) -lt $until) {
  $box = & $byId '1152'
  # the OK button is id 1 of window class Button (UI Automation shows it as a pane): rows of the dialog's file list can also have the id 1 (seen 2026-11-24)
  $sel = $dlg.FindFirst($T::Descendants, (New-Object System.Windows.Automation.AndCondition(
    (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, '1')),
    (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Button')))))
  if (-not ($box -and $sel)) { Start-Sleep -Milliseconds 500 }
}
if (-not $box) { ($log + 'no Folder box (1152)') -join '; '; exit 1 }
if (-not $sel) { ($log + 'no OK button (1)') -join '; '; exit 1 }
$hBox = [IntPtr]$box.Current.NativeWindowHandle; $hSel = [IntPtr]$sel.Current.NativeWindowHandle
# (class, type, handle and patterns only: never names, which can be the user's file names)
$desc = { param($e) "$($e.Current.ClassName)/$(& $ctl $e)/h=$($e.Current.NativeWindowHandle)/patterns=$(($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'PatternIdentifiers.Pattern','' }) -join ',')" }
if ($hBox -eq [IntPtr]::Zero -or $hSel -eq [IntPtr]::Zero) { ($log + "no window handles: box $(& $desc $box); button $(& $desc $sel)") -join '; '; exit 1 }
$U::SendMessageW($hBox, 0x000C, [IntPtr]::Zero, $Path) | Out-Null   # WM_SETTEXT
Start-Sleep -Milliseconds 300
$log += "button '$($sel.Current.Name)'"
$U::PostMessageW($hSel, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null   # BM_CLICK
$log += "chose '$Path'"

# 2. the browser's prompt: "Allow this site to edit files?" (Chrome 158, Edge 158), the button named $Allow
$btn = $null; $texts = ''
while (-not $btn -and (Get-Date) -lt $deadline) {
  foreach ($w in ($A::RootElement.FindAll($T::Children, $C) | Where-Object { & $mine $_ })) {
    $els = $w.FindAll($T::Descendants, $C)
    $btn = $els | Where-Object { (& $ctl $_) -eq 'ControlType.Button' -and $_.Current.Name -eq $Allow } | Select-Object -First 1
    if ($btn) {
      $box2 = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($btn)
      for ($k = 0; $k -lt 3 -and $box2; $k++) { $box2 = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($box2) }
      if ($box2) { $texts = ($box2.FindAll($T::Descendants, $C) | Where-Object { (& $ctl $_) -eq 'ControlType.Text' } | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' | ' }
      break
    }
  }
  if (-not $btn) { Start-Sleep -Milliseconds 300 }
}
if (-not $btn) {
  # what the browser shows instead (its own views, not the page): buttons and texts of the browser windows
  $seen = foreach ($w in ($A::RootElement.FindAll($T::Children, $C) | Where-Object { & $mine $_ })) {
    $w.FindAll($T::Descendants, $C) | Where-Object { (& $ctl $_) -match 'Button|Text' -and $_.Current.Name -and $_.Current.ClassName -notmatch '^$|html|Chrome_RenderWidget' } |
      ForEach-Object { "$($_.Current.ClassName):$($_.Current.Name)" } }
  ($log + "no '$Allow' prompt within $TimeoutSec s; browser shows: $((@($seen) | Select-Object -Unique) -join ' | ')") -join '; '; exit 2
}
# The browser ignores a press on a prompt that has only just appeared (input protection against clickjacking), so wait, press,
# and check that the prompt went away; press again if not.
$gone = $false
for ($try = 1; $try -le 3 -and -not $gone; $try++) {
  Start-Sleep -Milliseconds 1500
  try { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { $gone = $true; break }
  Start-Sleep -Milliseconds 800
  try { $null = $btn.Current.Name; $gone = $btn.Current.IsOffscreen } catch { $gone = $true }
}
($log + "prompt: $texts" + "pressed '$Allow' ($([Math]::Min($try, 3)) time(s))" + ($(if ($gone) { 'prompt closed' } else { 'prompt still open' }))) -join '; '
if ($gone) { exit 0 } else { exit 3 }
