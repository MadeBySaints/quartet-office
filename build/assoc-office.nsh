; Register the one Quartet Office executable as an Open With choice for .docx,
; .xlsx and .pptx. Each format keeps its own ProgID, but every command points at
; the same exe, which opens the matching tab. The user's default handler is
; deliberately left alone.

!include "LogicLib.nsh"
!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER
Var QuartetLegacyFound
Var QuartetLegacyCheck
Var QuartetLegacyCommand
Var QuartetLegacyDocs
Var QuartetLegacySheets
Var QuartetLegacySlides
Var QuartetLegacyPhotos
Var QuartetLegacyOffice
!endif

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

!ifndef BUILD_UNINSTALLER
/* One pass over the uninstall keys records each legacy app's uninstall command.
   Running them while enumerating would shift the key indexes and could skip one.
   The old "Quartet Office" launcher is deliberately absent: it shares v3's name
   and its uninstaller must never run over the new install. */
Function QuartetLegacyCount
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $QuartetLegacyFound 0
  StrCpy $QuartetLegacyDocs ""
  StrCpy $QuartetLegacySheets ""
  StrCpy $QuartetLegacySlides ""
  StrCpy $QuartetLegacyPhotos ""
  StrCpy $QuartetLegacyOffice ""
  StrCpy $R0 0
  QuartetLegacyCount_loop:
    EnumRegKey $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" $R0
    StrCmp $R1 "" QuartetLegacyCount_done
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "DisplayName"
    ; DisplayName carries the version ("Quartet Docs 2.4.1"), so compare the
    ; stable name prefix rather than the whole value.
    StrCpy $R3 $R2 12
    StrCmp $R3 "Quartet Docs" 0 QuartetLegacyCount_sheets
      ReadRegStr $QuartetLegacyDocs HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "UninstallString"
      Goto QuartetLegacyCount_next
    QuartetLegacyCount_sheets:
    StrCpy $R3 $R2 14
    StrCmp $R3 "Quartet Sheets" 0 QuartetLegacyCount_slides
      ReadRegStr $QuartetLegacySheets HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "UninstallString"
      Goto QuartetLegacyCount_next
    QuartetLegacyCount_slides:
    StrCpy $R3 $R2 14
    StrCmp $R3 "Quartet Slides" 0 QuartetLegacyCount_photos
      ReadRegStr $QuartetLegacySlides HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "UninstallString"
      Goto QuartetLegacyCount_next
    QuartetLegacyCount_photos:
    StrCpy $R3 $R2 14
    StrCmp $R3 "Quartet Photos" 0 QuartetLegacyCount_office
      ReadRegStr $QuartetLegacyPhotos HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "UninstallString"
      Goto QuartetLegacyCount_next
    QuartetLegacyCount_office:
    ; The old launcher shares v3's name. Only a 2.x DisplayVersion may be
    ; removed, so reinstalling or upgrading v3 never runs v3's own uninstaller.
    StrCpy $R3 $R2 14
    StrCmp $R3 "Quartet Office" 0 QuartetLegacyCount_next
      ReadRegStr $R3 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "DisplayVersion"
      StrCpy $R3 $R3 2
      StrCmp $R3 "2." 0 QuartetLegacyCount_next
      ReadRegStr $QuartetLegacyOffice HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R1" "UninstallString"
    QuartetLegacyCount_next:
    IntOp $R0 $R0 + 1
    Goto QuartetLegacyCount_loop
  QuartetLegacyCount_done:
  StrCmp $QuartetLegacyDocs "" +2
    IntOp $QuartetLegacyFound $QuartetLegacyFound + 1
  StrCmp $QuartetLegacySheets "" +2
    IntOp $QuartetLegacyFound $QuartetLegacyFound + 1
  StrCmp $QuartetLegacySlides "" +2
    IntOp $QuartetLegacyFound $QuartetLegacyFound + 1
  StrCmp $QuartetLegacyPhotos "" +2
    IntOp $QuartetLegacyFound $QuartetLegacyFound + 1
  StrCmp $QuartetLegacyOffice "" +2
    IntOp $QuartetLegacyFound $QuartetLegacyFound + 1
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

/* Run one old uninstaller in place with `_?=`. Without it an NSIS uninstaller
   copies itself to %TEMP% and returns at once, so the old process could delete
   the ProgIDs after v3 has written them. `/KEEP_APP_DATA` protects the shared
   profile; `/currentuser` matches the per-user install. */
Function QuartetLegacyExec
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R1 $QuartetLegacyCommand
  StrCpy $R2 $R1 1
  StrCmp $R2 '"' 0 QuartetLegacyExec_unquoted
    StrCpy $R1 $R1 "" 1
    StrCpy $R3 0
  QuartetLegacyExec_scan:
    StrCpy $R2 $R1 1 $R3
    StrCmp $R2 '"' QuartetLegacyExec_found
    StrCmp $R2 "" QuartetLegacyExec_unquoted
    IntOp $R3 $R3 + 1
    Goto QuartetLegacyExec_scan
  QuartetLegacyExec_found:
    StrCpy $R1 $R1 $R3
  QuartetLegacyExec_unquoted:
  Push $R1
  Call GetFileParent
  Pop $R2
  DetailPrint "Removing legacy Quartet app: $R1"
  ExecWait '"$R1" /S /KEEP_APP_DATA /currentuser --updated _?=$R2' $R3
  DetailPrint "Legacy uninstaller exit $R3"
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function QuartetLegacyRun
  StrCmp $QuartetLegacyDocs "" QuartetLegacyRun_sheets
    StrCpy $QuartetLegacyCommand $QuartetLegacyDocs
    Call QuartetLegacyExec
  QuartetLegacyRun_sheets:
  StrCmp $QuartetLegacySheets "" QuartetLegacyRun_slides
    StrCpy $QuartetLegacyCommand $QuartetLegacySheets
    Call QuartetLegacyExec
  QuartetLegacyRun_slides:
  StrCmp $QuartetLegacySlides "" QuartetLegacyRun_photos
    StrCpy $QuartetLegacyCommand $QuartetLegacySlides
    Call QuartetLegacyExec
  QuartetLegacyRun_photos:
  StrCmp $QuartetLegacyPhotos "" QuartetLegacyRun_office
    StrCpy $QuartetLegacyCommand $QuartetLegacyPhotos
    Call QuartetLegacyExec
  QuartetLegacyRun_office:
  StrCmp $QuartetLegacyOffice "" QuartetLegacyRun_done
    StrCpy $QuartetLegacyCommand $QuartetLegacyOffice
    Call QuartetLegacyExec
  QuartetLegacyRun_done:
FunctionEnd

/* Offer the cleanup only when a legacy app is actually installed; a fresh
   machine sees no extra page. It runs before the install page, so the old
   uninstallers remove their own ProgIDs before v3 registers the new ones. */
Function QuartetLegacyPageCreate
  Call QuartetLegacyCount
  StrCmp $QuartetLegacyFound "0" 0 QuartetLegacyPage_found
    Abort
  QuartetLegacyPage_found:
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 34u "Quartet 2.4.1 installed Office, Docs, Sheets, Slides and Photos as separate programs. Removing them now leaves one Quartet Office and stops an old uninstaller from clearing the new Open With entries."
  Pop $0
  ${NSD_CreateCheckbox} 0 42u 100% 12u "Remove the old Quartet program installs (your documents stay)"
  Pop $QuartetLegacyCheck
  ${NSD_Check} $QuartetLegacyCheck
  /* Give this page its own header; without it MUI keeps showing the directory
     page's title, and a test cannot tell which page is active. */
  GetDlgItem $0 $HWNDPARENT 1037
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Remove the old Quartet apps"
  GetDlgItem $0 $HWNDPARENT 1038
  SendMessage $0 ${WM_SETTEXT} 0 "STR:One Quartet Office will remain."
  nsDialogs::Show
FunctionEnd

Function QuartetLegacyPageLeave
  ${NSD_GetState} $QuartetLegacyCheck $0
  StrCmp $0 "1" 0 QuartetLegacyPage_done
    Call QuartetLegacyRun
  QuartetLegacyPage_done:
FunctionEnd

!macro customPageAfterChangeDir
  Page custom QuartetLegacyPageCreate QuartetLegacyPageLeave
!macroend

/* A silent /S install cannot show the page, so an unattended upgrade removes
   the 2.x apps without asking. The version guard above keeps v3 out of it. */
!macro customInit
  ${If} ${Silent}
    Call QuartetLegacyCount
    StrCmp $QuartetLegacyFound "0" +2
      Call QuartetLegacyRun
  ${EndIf}
!macroend
!endif

!macro customInstall
  ; v2.4.1 shipped five per-app installs. The page before this removed the four
  ; program installs when asked; either way, clear their visible shortcuts so an
  ; upgrade shows one app. A skipped cleanup leaves the old ProgID owners, so
  ; document that they should be uninstalled first.
  Delete "$SMPROGRAMS\Quartet Office\Quartet Docs.lnk"
  Delete "$SMPROGRAMS\Quartet Office\Quartet Sheets.lnk"
  Delete "$SMPROGRAMS\Quartet Office\Quartet Slides.lnk"
  Delete "$SMPROGRAMS\Quartet Office\Quartet Photos.lnk"
  Delete "$DESKTOP\Quartet Docs.lnk"
  Delete "$DESKTOP\Quartet Sheets.lnk"
  Delete "$DESKTOP\Quartet Slides.lnk"
  Delete "$DESKTOP\Quartet Photos.lnk"

  !insertmacro QuartetFormat ".docx" "Quartet.Docs.Document" "Quartet document"
  !insertmacro QuartetFormat ".xlsx" "Quartet.Sheets.Workbook" "Quartet workbook"
  !insertmacro QuartetFormat ".pptx" "Quartet.Slides.Presentation" "Quartet presentation"
!macroend

!macro customUnInstall
  !insertmacro QuartetForget ".docx" "Quartet.Docs.Document"
  !insertmacro QuartetForget ".xlsx" "Quartet.Sheets.Workbook"
  !insertmacro QuartetForget ".pptx" "Quartet.Slides.Presentation"
!macroend
