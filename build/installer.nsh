!ifndef BUILD_UNINSTALLER

!include "LogicLib.nsh"
!include "nsDialogs.nsh"

Var BillOutputDirectory
Var BillOutputDirectoryInput
Var BillOutputDirectoryBrowseButton

!macro customInit
  StrCpy $BillOutputDirectory "$DOCUMENTS\Shree Krishna Enterprise\Bills"
!macroend

!macro customPageAfterChangeDir
  Page custom BillOutputDirectoryPageCreate BillOutputDirectoryPageLeave
!macroend

Function BillOutputDirectoryPageCreate
  StrCpy $BillOutputDirectory "$DOCUMENTS\Shree Krishna Enterprise\Bills"
  IfFileExists "$INSTDIR\resources\bill-output-dir.txt" 0 billOutputUseDefault
  FileOpen $0 "$INSTDIR\resources\bill-output-dir.txt" r
  IfErrors billOutputUseDefault
  FileRead $0 $BillOutputDirectory
  FileClose $0
  StrCmp $BillOutputDirectory "$DESKTOP\SK12345\Bills" billOutputUseDefault
  Goto billOutputUseConfigured

billOutputUseDefault:
  StrCpy $BillOutputDirectory "$DOCUMENTS\Shree Krishna Enterprise\Bills"

billOutputUseConfigured:
  ${If} $BillOutputDirectory == ""
    StrCpy $BillOutputDirectory "$DOCUMENTS\Shree Krishna Enterprise\Bills"
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 14u "Bill storage location"
  Pop $1
  ${NSD_CreateLabel} 0 18u 100% 28u "Choose a writable folder for bill PDFs and module data. Avoid protected folders such as Public Desktop and Program Files."
  Pop $1
  ${NSD_CreateDirRequest} 0 52u 78% 14u "$BillOutputDirectory"
  Pop $BillOutputDirectoryInput
  ${NSD_CreateBrowseButton} 80% 52u 20% 14u "Browse..."
  Pop $BillOutputDirectoryBrowseButton
  ${NSD_OnClick} $BillOutputDirectoryBrowseButton BillOutputDirectoryBrowse
  nsDialogs::Show
FunctionEnd

Function BillOutputDirectoryBrowse
  ${NSD_GetText} $BillOutputDirectoryInput $BillOutputDirectory
  nsDialogs::SelectFolderDialog "Select bill storage folder" "$BillOutputDirectory"
  Pop $0
  ${If} $0 != error
  ${AndIf} $0 != ""
    StrCpy $BillOutputDirectory $0
    ${NSD_SetText} $BillOutputDirectoryInput $BillOutputDirectory
  ${EndIf}
FunctionEnd

Function BillOutputDirectoryPageLeave
  ${NSD_GetText} $BillOutputDirectoryInput $BillOutputDirectory
  ${If} $BillOutputDirectory == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "Select a folder for generated bills to continue."
    Abort
  ${EndIf}

  CreateDirectory "$BillOutputDirectory"
  IfErrors billOutputCreateFailed
  GetTempFileName $0 "$BillOutputDirectory"
  IfErrors billOutputCreateFailed
  Delete $0
  IfErrors billOutputCreateFailed
  Return

billOutputCreateFailed:
  MessageBox MB_ICONEXCLAMATION|MB_OK "The selected bill folder could not be created. Choose another folder."
  Abort

FunctionEnd

!macro customInstall
  CreateDirectory "$BillOutputDirectory"
  IfErrors billOutputInstallFolderFailed
  FileOpen $0 "$INSTDIR\resources\bill-output-dir.txt" w
  IfErrors billOutputInstallConfigFailed
  FileWrite $0 "$BillOutputDirectory"
  FileClose $0
  Goto billOutputInstallConfigSaved

billOutputInstallFolderFailed:
  MessageBox MB_ICONSTOP|MB_OK "The selected bill folder could not be created."
  Abort

billOutputInstallConfigFailed:
  MessageBox MB_ICONSTOP|MB_OK "The bill folder setting could not be saved. Run the installer again or contact support."
  Abort

billOutputInstallConfigSaved:
!macroend

!endif
