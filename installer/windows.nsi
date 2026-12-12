Target amd64-unicode
Unicode true
!include "MUI2.nsh"

!ifndef payload_dir
  !error "Set payload_dir to the prepared files."
!endif
!ifndef output_file
  !define output_file "CS2-Tactical-Setup.exe"
!endif

Name "CS2 Tactical"
OutFile "${output_file}"
InstallDir "$LOCALAPPDATA\Programs\CS2 Tactical"
InstallDirRegKey HKCU "Software\CS2 Tactical" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show

VIProductVersion "1.0.1.0"
VIAddVersionKey "ProductName" "CS2 Tactical"
VIAddVersionKey "FileDescription" "CS2 Tactical Installer"
VIAddVersionKey "FileVersion" "1.0.1"
VIAddVersionKey "LegalCopyright" "CS2 Tactical contributors"

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunViewer
!define MUI_FINISHPAGE_RUN_TEXT "Open CS2 Tactical"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "CS2 Tactical"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File "${payload_dir}/cs2viewer.exe"
  File "${payload_dir}/installed.flag"
  File "${payload_dir}/LICENSE"
  SetOutPath "$INSTDIR\tools"
  File /r "${payload_dir}/tools/*"
  SetOutPath "$INSTDIR\extension"
  File /r "${payload_dir}/extension/*"
  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "Software\CS2 Tactical" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "DisplayName" "CS2 Tactical"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "DisplayVersion" "1.0.1"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "DisplayIcon" "$INSTDIR\cs2viewer.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\CS2 Tactical"
  CreateShortCut "$SMPROGRAMS\CS2 Tactical\CS2 Tactical.lnk" "$INSTDIR\cs2viewer.exe"
  CreateShortCut "$SMPROGRAMS\CS2 Tactical\Uninstall.lnk" "$INSTDIR\uninstall.exe"

  ReadRegStr $0 HKCU "Software\Classes\cs2viewer\shell\open\command" ""
  StrCmp $0 "" set_protocol
  StrCmp $0 '"$INSTDIR\cs2viewer.exe" "%1"' set_protocol done
  set_protocol:
    WriteRegStr HKCU "Software\Classes\cs2viewer" "" "URL:CS2 Tactical"
    WriteRegStr HKCU "Software\Classes\cs2viewer" "URL Protocol" ""
    WriteRegStr HKCU "Software\Classes\cs2viewer\shell\open\command" "" '"$INSTDIR\cs2viewer.exe" "%1"'
  done:
SectionEnd

Function RunViewer
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\cs2viewer.exe"'
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\CS2 Tactical\CS2 Tactical.lnk"
  Delete "$SMPROGRAMS\CS2 Tactical\Uninstall.lnk"
  RMDir "$SMPROGRAMS\CS2 Tactical"
  ReadRegStr $0 HKCU "Software\Classes\cs2viewer\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\cs2viewer.exe" "%1"' 0 +2
  DeleteRegKey HKCU "Software\Classes\cs2viewer"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CS2 Tactical"
  DeleteRegKey HKCU "Software\CS2 Tactical"
  Delete "$INSTDIR\cs2viewer.exe"
  Delete "$INSTDIR\installed.flag"
  Delete "$INSTDIR\LICENSE"
  RMDir /r "$INSTDIR\tools"
  RMDir /r "$INSTDIR\extension"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
