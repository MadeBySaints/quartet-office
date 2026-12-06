; Register Quartet Docs as an Open With choice for .docx.
; The user's default handler is deliberately left alone.

!macro customInstall
  WriteRegStr HKCU "Software\Classes\Quartet.Docs.Document" "" "Quartet document"
  WriteRegStr HKCU "Software\Classes\Quartet.Docs.Document\DefaultIcon" "" "$INSTDIR\Quartet Docs.exe,0"
  WriteRegStr HKCU "Software\Classes\Quartet.Docs.Document\shell\open" "" "Open with Quartet Docs"
  WriteRegStr HKCU "Software\Classes\Quartet.Docs.Document\shell\open\command" "" '"$INSTDIR\Quartet Docs.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Quartet.Docs.Document\Application" "ApplicationName" "Quartet Docs"
  WriteRegNone HKCU "Software\Classes\.docx\OpenWithProgids" "Quartet.Docs.Document"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.docx\OpenWithProgids" "Quartet.Docs.Document"
  ReadRegStr $R9 HKCU "Software\Classes\.docx" ""
  StrCmp $R9 "Quartet.Docs.Document" 0 +2
    DeleteRegValue HKCU "Software\Classes\.docx" ""
  ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.docx\UserChoice" "ProgId"
  StrCmp $R9 "Quartet.Docs.Document" 0 +2
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.docx\UserChoice"
  DeleteRegKey HKCU "Software\Classes\Quartet.Docs.Document"
!macroend
