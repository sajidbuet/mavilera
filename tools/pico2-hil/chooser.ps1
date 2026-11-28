# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
# chooser.ps1 -- answer Chrome's WebUSB device chooser in a visible window by UI Automation, as a person would: select the
# list entry whose name matches -Device and press the chooser's Connect button. Used once per test profile by the
# unattended P1-F3 runs (tools/pico2-hil/run.mjs); the grant then persists in that profile (getDevices). Development only.
#   powershell -File chooser.ps1 [-Device 'RP2350 Boot'] [-TimeoutSec 20]
#   powershell -File chooser.ps1 -Cancel        press Cancel on an open chooser (one that lists nothing to choose)
param([string]$Device = 'RP2350', [int]$TimeoutSec = 20, [switch]$Cancel)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.Condition]::TrueCondition
$deadline = (Get-Date).AddSeconds($TimeoutSec)
# Select a chooser row. Chrome 158's serial chooser maps SelectionItemPattern.Select() on any row to its FIRST row (seen
# 2026-11-23: Select() on COM5 selected COM2), so invoke the row's parent (the list's row element) instead. No keyboard or mouse
# input: the PC may be in use and keys would go to whatever window has the focus.
function Select-Row($row) {
  $parent = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($row)
  try { $parent.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {}
  Start-Sleep -Milliseconds 400
}
if ($Cancel) {
  while ((Get-Date) -lt $deadline) {
    $wins = $A::RootElement.FindAll($T::Children, $C) | Where-Object { $_.Current.ClassName -like 'Chrome_WidgetWin*' }
    foreach ($w in $wins) {
      $all = $w.FindAll($T::Descendants, $C)
      $connect = $all | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Connect' } | Select-Object -First 1
      if (-not $connect) { continue }
      # the chooser's own Cancel: the sibling of its Connect, never a button of the web page
      $box = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($connect)
      $cancelBtn = $box.FindAll($T::Children, $C) | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Cancel' } | Select-Object -First 1
      $dlg = $box; for ($k = 0; $k -lt 4 -and $dlg; $k++) { $dlg = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($dlg) }
      if ($dlg) { $all = $dlg.FindAll($T::Descendants, $C) }
      if ($connect -and $cancelBtn) {
        $texts = ($all | Where-Object { $_.Current.ControlType.ProgrammaticName -match 'Text|ListItem' } | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' | '
        $cancelBtn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        "cancelled; the chooser showed: $texts"
        exit 0
      }
    }
    Start-Sleep -Milliseconds 300
  }
  'no chooser to cancel'
  exit 1
}
while ((Get-Date) -lt $deadline) {
  $wins = $A::RootElement.FindAll($T::Children, $C) | Where-Object { $_.Current.ClassName -like 'Chrome_WidgetWin*' }
  foreach ($w in $wins) {
    $all = $w.FindAll($T::Descendants, $C)
    $connect = $all | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Connect' -and $_.GetSupportedPatterns().ProgrammaticName -contains 'InvokePatternIdentifiers.Pattern' } | Select-Object -First 1
    if (-not $connect) { continue }
    # search only the chooser itself: the nearest ancestor of Connect that holds a matching entry, never the web page
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $scope = $connect; $item = $null
    for ($k = 0; $k -lt 6 -and -not $item; $k++) {
      $scope = $walker.GetParent($scope); if (-not $scope -or $scope.Current.ControlType.ProgrammaticName -eq 'ControlType.Document') { break }
      $item = $scope.FindAll($T::Descendants, $C) | Where-Object { $_.Current.Name -like "*$Device*" -and $_.Current.ControlType.ProgrammaticName -match 'ListItem|TreeItem|DataItem|Text' } | Select-Object -First 1
    }
    if ($item -and $connect) {
      $target = $item
      # a Text inside a list row: select its row
      $p = [System.Windows.Automation.TreeWalker]::ControlViewWalker
      for ($i = 0; $i -lt 3 -and -not ($target.GetSupportedPatterns() | Where-Object { $_.ProgrammaticName -match 'SelectionItem' }); $i++) { $target = $p.GetParent($target) }
      # Chrome's serial chooser selects its first row on SelectionItemPattern.Select() of any row, so Connect would grant
      # that row (2026-11-23: COM2 granted instead of the Pico's COM5). Invoke the row (Select-Row); press Connect only when
      # the wanted row reports itself selected. run.mjs M01 also checks the granted port's USB ids in the page.
      $isSel = { param($e) try { $e.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected } catch { $false } }
      Select-Row $target
      if (-not (& $isSel $target)) { "not selected: $($item.Current.Name); Connect not pressed"; exit 2 }
      $connect.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      "chosen: $($item.Current.Name)"
      exit 0
    }
  }
  Start-Sleep -Milliseconds 300
}
"no chooser with '$Device' and a Connect button within $TimeoutSec s"
exit 1
