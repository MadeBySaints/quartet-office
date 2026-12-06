; Register the one Quartet Office executable as an Open With choice for .docx,
; .xlsx and .pptx. Each format keeps its own ProgID, but every command points at
; the same exe, which opens the matching tab. The user's default handler is
; deliberately left alone.

!macro QuartetFormat EXT PROGID LABEL
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\Quartet Office.exe,0"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open" "" "Open with Quartet Office"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\Quartet Office.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\${PROGID}\Application" "ApplicationName" "Quartet Office"
  WriteRegNone HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
!macroend

!macro QuartetForget EXT PROGID
  DeleteRegValue HKCU "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
  ReadRegStr $R9 HKCU "Software\Classes\${EXT}" ""
  StrCmp $R9 "${PROGID}" 0 +2
    DeleteRegValue HKCU "Software\Classes\${EXT}" ""
  ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\${EXT}\UserChoice" "ProgId"
  StrCmp $R9 "${PROGID}" 0 +2
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\${EXT}\UserChoice"
  DeleteRegKey HKCU "Software\Classes\${PROGID}"
!macroend

!macro customInstall
  !insertmacro QuartetFormat ".docx" "Quartet.Docs.Document" "Quartet document"
  !insertmacro QuartetFormat ".xlsx" "Quartet.Sheets.Workbook" "Quartet workbook"
  !insertmacro QuartetFormat ".pptx" "Quartet.Slides.Presentation" "Quartet presentation"
!macroend

!macro customUnInstall
  !insertmacro QuartetForget ".docx" "Quartet.Docs.Document"
  !insertmacro QuartetForget ".xlsx" "Quartet.Sheets.Workbook"
  !insertmacro QuartetForget ".pptx" "Quartet.Slides.Presentation"
!macroend
