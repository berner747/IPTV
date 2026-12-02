; ComicShelf.exe — tiny launcher that starts the bundled Node.js server with no console window.
; Arguments are passed through (e.g. "ComicShelf.exe --stop").
Unicode true
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef STAGE
  !define STAGE "..\build\win"
!endif

Name "ComicShelf"
OutFile "${STAGE}\ComicShelf.exe"
Icon "${STAGE}\comicshelf.ico"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
ShowInstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "ComicShelf"
VIAddVersionKey "FileDescription" "ComicShelf comic library"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT License"

!include "FileFunc.nsh"

Section
  ${GetParameters} $0
  IfFileExists "$EXEDIR\node\node.exe" +3
    MessageBox MB_ICONSTOP "ComicShelf is incomplete: $EXEDIR\node\node.exe is missing. Please reinstall."
    Quit
  ; SW_HIDE: the server runs in the background; the UI opens in the default browser.
  ExecShell "open" "$EXEDIR\node\node.exe" '"$EXEDIR\app\src\launcher.js" $0' SW_HIDE
SectionEnd
