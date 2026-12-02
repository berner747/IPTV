; ComicShelf Windows installer (per-user, no administrator rights needed).
Unicode true
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef STAGE
  !define STAGE "..\build\win"
!endif
!ifndef OUTDIR
  !define OUTDIR "..\dist"
!endif

!define APP "ComicShelf"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"

Name "${APP}"
OutFile "${OUTDIR}\${APP}-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\${APP}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APP} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT License"

!include "MUI2.nsh"

!define MUI_ICON "${STAGE}\comicshelf.ico"
!define MUI_UNICON "${STAGE}\comicshelf.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This will install ${APP} ${VERSION}, a library and reader for your comic book files (.cbr, .cbz and .zip batches).$\r$\n$\r$\n${APP} runs in the background and opens in your web browser. Your comics and library data are kept in your user folder (ComicShelf) and are never removed by the uninstaller.$\r$\n$\r$\nNo administrator rights are needed."
!define MUI_FINISHPAGE_RUN "$INSTDIR\ComicShelf.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP} now"
; The "readme" checkbox is used for the optional desktop shortcut
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcut

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${STAGE}\LICENSE.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; Stop a running copy so its files can be replaced/removed.
!macro StopApp
  IfFileExists "$INSTDIR\node\node.exe" 0 +3
    nsExec::Exec '"$INSTDIR\node\node.exe" "$INSTDIR\app\src\launcher.js" --stop'
    Pop $0
!macroend

Function CreateDesktopShortcut
  CreateShortCut "$DESKTOP\${APP}.lnk" "$INSTDIR\ComicShelf.exe" "" "$INSTDIR\ComicShelf.exe" 0
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  !insertmacro StopApp
  ; Replace the old app code entirely (keeps stale files from previous versions out)
  RMDir /r "$INSTDIR\app"

  File "${STAGE}\ComicShelf.exe"
  File "${STAGE}\comicshelf.ico"
  File "${STAGE}\LICENSE.txt"
  SetOutPath "$INSTDIR\node"
  File /r "${STAGE}\node\*.*"
  SetOutPath "$INSTDIR\app"
  File /r "${STAGE}\app\*.*"
  SetOutPath "$INSTDIR"

  CreateDirectory "$SMPROGRAMS\${APP}"
  CreateShortCut "$SMPROGRAMS\${APP}\${APP}.lnk" "$INSTDIR\ComicShelf.exe" "" "$INSTDIR\ComicShelf.exe" 0
  CreateShortCut "$SMPROGRAMS\${APP}\Stop ${APP}.lnk" "$INSTDIR\ComicShelf.exe" "--stop" "$INSTDIR\comicshelf.ico" 0
  CreateShortCut "$SMPROGRAMS\${APP}\Uninstall ${APP}.lnk" "$INSTDIR\Uninstall.exe"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\${APP}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\comicshelf.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" ${SIZE_KB}
SectionEnd

Section "Uninstall"
  !insertmacro StopApp
  Delete "$DESKTOP\${APP}.lnk"
  RMDir /r "$SMPROGRAMS\${APP}"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\node"
  Delete "$INSTDIR\ComicShelf.exe"
  Delete "$INSTDIR\comicshelf.ico"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\${APP}"
  DetailPrint "Your comics and library data in $PROFILE\ComicShelf were kept."
SectionEnd
