; Register Quartet Sheets as an Open With choice for .xlsx.
; The user's default handler is deliberately left alone.

!macro customInstall
  WriteRegStr HKCU "Software\Classes\Quartet.Sheets.Workbook" "" "Quartet workbook"
  WriteRegStr HKCU "Software\Classes\Quartet.Sheets.Workbook\DefaultIcon" "" "$INSTDIR\Quartet Sheets.exe,0"
  WriteRegStr HKCU "Software\Classes\Quartet.Sheets.Workbook\shell\open" "" "Open with Quartet Sheets"
  WriteRegStr HKCU "Software\Classes\Quartet.Sheets.Workbook\shell\open\command" "" '"$INSTDIR\Quartet Sheets.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Quartet.Sheets.Workbook\Application" "ApplicationName" "Quartet Sheets"
  WriteRegNone HKCU "Software\Classes\.xlsx\OpenWithProgids" "Quartet.Sheets.Workbook"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.xlsx\OpenWithProgids" "Quartet.Sheets.Workbook"
  ReadRegStr $R9 HKCU "Software\Classes\.xlsx" ""
  StrCmp $R9 "Quartet.Sheets.Workbook" 0 +2
    DeleteRegValue HKCU "Software\Classes\.xlsx" ""
  ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.xlsx\UserChoice" "ProgId"
  StrCmp $R9 "Quartet.Sheets.Workbook" 0 +2
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.xlsx\UserChoice"
  DeleteRegKey HKCU "Software\Classes\Quartet.Sheets.Workbook"
!macroend
