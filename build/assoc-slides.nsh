; Register Quartet Slides as an Open With choice for .pptx.
; The user's default handler is deliberately left alone.

!macro customInstall
  WriteRegStr HKCU "Software\Classes\Quartet.Slides.Presentation" "" "Quartet presentation"
  WriteRegStr HKCU "Software\Classes\Quartet.Slides.Presentation\DefaultIcon" "" "$INSTDIR\Quartet Slides.exe,0"
  WriteRegStr HKCU "Software\Classes\Quartet.Slides.Presentation\shell\open" "" "Open with Quartet Slides"
  WriteRegStr HKCU "Software\Classes\Quartet.Slides.Presentation\shell\open\command" "" '"$INSTDIR\Quartet Slides.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Quartet.Slides.Presentation\Application" "ApplicationName" "Quartet Slides"
  WriteRegNone HKCU "Software\Classes\.pptx\OpenWithProgids" "Quartet.Slides.Presentation"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.pptx\OpenWithProgids" "Quartet.Slides.Presentation"
  ReadRegStr $R9 HKCU "Software\Classes\.pptx" ""
  StrCmp $R9 "Quartet.Slides.Presentation" 0 +2
    DeleteRegValue HKCU "Software\Classes\.pptx" ""
  ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pptx\UserChoice" "ProgId"
  StrCmp $R9 "Quartet.Slides.Presentation" 0 +2
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pptx\UserChoice"
  DeleteRegKey HKCU "Software\Classes\Quartet.Slides.Presentation"
!macroend
