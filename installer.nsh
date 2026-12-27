; A running session can contain unsaved audio. Never kill the DAW to replace it.
!macro customHeader
  LangString closeStudio ${LANG_KOREAN} "작업을 저장하고 xinsink를 완전히 종료한 다음 다시 시도해 주세요."
  LangString closeStudio ${LANG_ENGLISH} "Save your work and close xinsink before trying again."
!macroend

!macro customCheckAppRunning
  checkStudio:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${nsProcess::Unload}
    ${If} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(closeStudio)" /SD IDCANCEL IDRETRY checkStudio
      SetErrorLevel 1
      Quit
    ${EndIf}
!macroend

; Keep the command and icon under our per-user ProgID. The .oto key may
; already be shared with another application. Never edit Explorer\UserChoice.
!macro customInstall
  Push $R0
  Push $R1
  Push $R2
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.oto\UserChoice" "ProgId"
  ReadRegStr $R1 HKCU "Software\Classes\.oto" ""
  ReadRegStr $R2 HKLM "Software\Classes\.oto" ""

  WriteRegStr HKCU "Software\Classes\xinsink.Project" "" "xinsink Project"
  WriteRegStr HKCU "Software\Classes\xinsink.Project" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Classes\xinsink.Project\DefaultIcon" "" '"$INSTDIR\resources\xinsink-project.ico",0'
  WriteRegStr HKCU "Software\Classes\xinsink.Project\shell" "" "open"
  WriteRegStr HKCU "Software\Classes\xinsink.Project\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegNone HKCU "Software\Classes\.oto\OpenWithProgids" "xinsink.Project"

  ${If} $R0 == ""
  ${AndIf} $R1 == ""
  ${AndIf} $R2 == ""
    WriteRegStr HKCU "Software\Classes\.oto" "" "xinsink.Project"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  Pop $R2
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

!macro customUnInstall
  ; Repair/upgrade runs the old uninstaller with --updated. Keep the
  ; association intact until customInstall refreshes its paths.
  ${IfNot} ${isUpdated}
    Push $R0
    Push $R1
    ReadRegStr $R0 HKCU "Software\Classes\xinsink.Project" "InstallDir"
    ReadRegStr $R1 HKCU "Software\Classes\xinsink.Project\shell\open\command" ""
    ${If} $R0 == "$INSTDIR"
      ${If} $R1 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
      ${OrIf} $R1 == ""
        ReadRegStr $R0 HKCU "Software\Classes\.oto" ""
        ${If} $R0 == "xinsink.Project"
          DeleteRegValue HKCU "Software\Classes\.oto" ""
        ${EndIf}
        DeleteRegValue HKCU "Software\Classes\.oto\OpenWithProgids" "xinsink.Project"
        DeleteRegKey /ifempty HKCU "Software\Classes\.oto\OpenWithProgids"
        DeleteRegKey /ifempty HKCU "Software\Classes\.oto"
        DeleteRegValue HKCU "Software\Classes\xinsink.Project\shell\open\command" ""
        DeleteRegKey /ifempty HKCU "Software\Classes\xinsink.Project\shell\open\command"
        DeleteRegKey /ifempty HKCU "Software\Classes\xinsink.Project\shell\open"
        DeleteRegValue HKCU "Software\Classes\xinsink.Project\shell" ""
        DeleteRegKey /ifempty HKCU "Software\Classes\xinsink.Project\shell"
        DeleteRegValue HKCU "Software\Classes\xinsink.Project\DefaultIcon" ""
        DeleteRegKey /ifempty HKCU "Software\Classes\xinsink.Project\DefaultIcon"
        DeleteRegValue HKCU "Software\Classes\xinsink.Project" "InstallDir"
        DeleteRegValue HKCU "Software\Classes\xinsink.Project" ""
        DeleteRegKey /ifempty HKCU "Software\Classes\xinsink.Project"
        System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
      ${EndIf}
    ${EndIf}
    Pop $R1
    Pop $R0
    ClearErrors
  ${EndIf}
!macroend
